import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import type {StoredAccount,MailChanges} from './types';
import type {MailMessage,CalendarEvent,Profile,MailPage} from '../../shared/workspace';
export class CommunicationsStore {
 readonly db:DatabaseSync;
 constructor(root:string){fs.mkdirSync(root,{recursive:true});this.db=new DatabaseSync(path.join(root,'communications.sqlite'));this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,provider TEXT NOT NULL,subject TEXT NOT NULL,email TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(provider,subject));
 CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS profile_accounts(profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,PRIMARY KEY(profile_id,account_id));
 CREATE TABLE IF NOT EXISTS messages(account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,id TEXT NOT NULL,sort_date INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(account_id,id));
 CREATE INDEX IF NOT EXISTS message_date ON messages(sort_date DESC,account_id,id);
 CREATE TABLE IF NOT EXISTS events(account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,range_key TEXT NOT NULL,id TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(account_id,range_key,id));
 CREATE TABLE IF NOT EXISTS calendar_ranges(account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,range_key TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,synced_at INTEGER NOT NULL,PRIMARY KEY(account_id,range_key));
 CREATE TABLE IF NOT EXISTS cursors(account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,kind TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(account_id,kind));
 CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT OR IGNORE INTO profiles(id,name) VALUES('default','Personal workspace');`);
  for(const a of this.accounts())if(a.syncStatus==='syncing')this.saveAccount({...a,syncStatus:'idle'});
 }
 transaction<T>(action:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const result=action();this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}}
 accounts():StoredAccount[]{return this.db.prepare('SELECT data FROM accounts ORDER BY email,id').all().map(r=>JSON.parse(String(r.data)));}
 account(id:string){return this.accounts().find(a=>a.id===id);}
 saveAccount(a:StoredAccount){this.db.prepare('INSERT INTO accounts(id,provider,subject,email,data) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET subject=excluded.subject,email=excluded.email,data=excluded.data').run(a.id,a.provider,a.subject,a.email,JSON.stringify(a));}
 removeAccount(id:string){this.db.prepare('DELETE FROM accounts WHERE id=?').run(id);}
 cursor(id:string,kind:string){const r=this.db.prepare('SELECT value FROM cursors WHERE account_id=? AND kind=?').get(id,kind);return r?String(r.value):undefined;}
 setCursor(id:string,kind:string,value:string){this.db.prepare('INSERT INTO cursors VALUES(?,?,?) ON CONFLICT(account_id,kind) DO UPDATE SET value=excluded.value').run(id,kind,value);}
 cacheMessage(message:MailMessage){const previous=this.message(message.accountId,message.id);const value={...message,body:message.body??previous?.body};this.db.prepare('INSERT INTO messages VALUES(?,?,?,?) ON CONFLICT(account_id,id) DO UPDATE SET sort_date=excluded.sort_date,data=excluded.data').run(value.accountId,value.id,Date.parse(value.date)||0,JSON.stringify(value));}
 message(accountId:string,id:string):MailMessage|undefined{const r=this.db.prepare('SELECT data FROM messages WHERE account_id=? AND id=?').get(accountId,id);return r?JSON.parse(String(r.data)):undefined;}
 applyMail(id:string,change:MailChanges){this.transaction(()=>{const retained=change.full?new Map(change.messages.map(m=>[m.id,this.message(id,m.id)?.body])):undefined;if(change.full)this.db.prepare('DELETE FROM messages WHERE account_id=?').run(id);for(const message of change.messages)this.cacheMessage({...message,body:message.body??retained?.get(message.id)});for(const key of change.removed)this.db.prepare('DELETE FROM messages WHERE account_id=? AND id=?').run(id,key);this.setCursor(id,'mail',change.cursor);});}
 mail(accountId:string|undefined,profileId:string|undefined,offset:number,limit:number,search=''):MailPage{
  const clauses:string[]=[],args:(string|number)[]=[];
  if(accountId){clauses.push('m.account_id=?');args.push(accountId);}if(profileId){clauses.push('m.account_id IN (SELECT account_id FROM profile_accounts WHERE profile_id=?)');args.push(profileId);}
  if(search){clauses.push("(json_extract(m.data,'$.subject') LIKE ? ESCAPE '!' OR json_extract(m.data,'$.from') LIKE ? ESCAPE '!' OR json_extract(m.data,'$.snippet') LIKE ? ESCAPE '!')");const term='%'+search.replace(/[!%_]/g,'!$&')+'%';args.push(term,term,term);}
  const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
  const rows=this.db.prepare('SELECT m.data FROM messages m'+where+' ORDER BY m.sort_date DESC,m.account_id,m.id LIMIT ? OFFSET ?').all(...args,limit+1,offset);
  return {messages:rows.slice(0,limit).map(r=>JSON.parse(String(r.data))),nextOffset:rows.length>limit?offset+limit:undefined};
 }
 cacheCalendar(id:string,start:string,end:string,events:CalendarEvent[]){const range=JSON.stringify([start,end]);this.transaction(()=>{this.db.prepare('DELETE FROM events WHERE account_id=? AND range_key=?').run(id,range);const insert=this.db.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?,?)');for(const e of events)insert.run(id,range,e.id,new Date(e.start).toISOString(),new Date(e.end).toISOString(),JSON.stringify(e));this.db.prepare('INSERT INTO calendar_ranges VALUES(?,?,?,?,?) ON CONFLICT(account_id,range_key) DO UPDATE SET synced_at=excluded.synced_at').run(id,range,start,end,Date.now());this.setCursor(id,'calendar:'+range,String(Date.now()));});}
 calendar(start:string,end:string,accountId?:string,profileId?:string):CalendarEvent[]{const result:CalendarEvent[]=[];for(const a of this.accounts().filter(a=>(!accountId||a.id===accountId)&&(!profileId||this.profileIds(a.id).includes(profileId)))){const range=this.db.prepare('SELECT range_key FROM calendar_ranges WHERE account_id=? AND start<=? AND end>=? ORDER BY synced_at DESC,rowid DESC LIMIT 1').get(a.id,start,end);if(!range)continue;result.push(...this.db.prepare('SELECT data FROM events WHERE account_id=? AND range_key=? AND start<? AND end>? ORDER BY start').all(a.id,String(range.range_key),end,start).map(r=>JSON.parse(String(r.data))));}return result.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));}
 profiles():Profile[]{return this.db.prepare('SELECT id,name FROM profiles ORDER BY name').all().map(r=>({id:String(r.id),name:String(r.name)}));}
 createProfile(name:string){const p={id:randomUUID(),name};this.db.prepare('INSERT INTO profiles VALUES(?,?)').run(p.id,p.name);return p;}
 associate(accountId:string,profileId:string,linked:boolean){if(linked)this.db.prepare('INSERT OR IGNORE INTO profile_accounts VALUES(?,?)').run(profileId,accountId);else this.db.prepare('DELETE FROM profile_accounts WHERE profile_id=? AND account_id=?').run(profileId,accountId);}
 profileIds(id:string){return this.db.prepare('SELECT profile_id FROM profile_accounts WHERE account_id=? ORDER BY profile_id').all(id).map(r=>String(r.profile_id));}
 meta(key:string){return this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value;}
 setMeta(key:string,value:string){this.db.prepare('INSERT OR REPLACE INTO metadata VALUES(?,?)').run(key,value);}
 close(){this.db.close();}
}
