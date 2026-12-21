import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type Collection='jobs'|'recordings'|'notes'|'assets';
const collections:Collection[]=['jobs','recordings','notes','assets'];

/** Workspace SQLite connection. Local query workers can open a read-only view. */
export class WorkspaceDatabase {
 readonly connection:DatabaseSync;
 private depth=0;
 constructor(readonly root:string,options:{readOnly?:boolean}={}){
  if(options.readOnly){
   this.connection=new DatabaseSync(path.join(root,'workspace.sqlite'),{readOnly:true});
   this.connection.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0; PRAGMA query_only=ON;');
   return;
  }
  fs.mkdirSync(root,{recursive:true});
  this.connection=new DatabaseSync(path.join(root,'workspace.sqlite'));
  this.connection.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000;');
  try{this.migrate();this.migrateCareer();}catch(error){this.connection.close();throw new Error('Could not migrate local data to SQLite. Original JSON files were retained. '+(error as Error).message);}
 }
 transaction<T>(run:()=>T,mode:'deferred'|'immediate'='immediate'):T{
  if(this.depth)return run();
  this.connection.exec(mode==='deferred'?'BEGIN':'BEGIN IMMEDIATE');this.depth++;
  try{const value=run();this.connection.exec('COMMIT');return value;}catch(error){this.connection.exec('ROLLBACK');throw error;}finally{this.depth--;}
 }
 private migrate(){
  const version=Number(this.connection.prepare('PRAGMA user_version').get()?.user_version);
  if(version>3)throw new Error('This database was created by a newer version of Workfolio.');
  if(version>=2)return;
  if(version===1){this.transaction(()=>{
   this.connection.exec('CREATE TABLE notes_tags (owner_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, tag TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(owner_id,tag)); CREATE INDEX notes_tag_lookup ON notes_tags(tag);');
   const notes=this.connection.prepare('SELECT data FROM notes ORDER BY position').all().map(row=>JSON.parse(String(row.data)));
   this.replace('notes',notes);this.connection.exec('PRAGMA user_version=2');
  });return;}
  this.transaction(()=>{
   this.connection.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)));
    CREATE TABLE IF NOT EXISTS transcripts (cache_key TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)));`);
   for(const name of collections)this.connection.exec(`CREATE TABLE ${name} (id TEXT PRIMARY KEY, position INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)));`);
   for(const name of ['jobs','recordings','notes'])this.connection.exec(`CREATE TABLE ${name}_tags (owner_id TEXT NOT NULL REFERENCES ${name}(id) ON DELETE CASCADE, tag TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(owner_id,tag)); CREATE INDEX ${name}_tag_lookup ON ${name}_tags(tag);`);
   const legacy=(file:string)=>{const target=path.join(this.root,file);return fs.existsSync(target)?JSON.parse(fs.readFileSync(target,'utf8')):undefined;};
   const settings=legacy('settings.json');if(settings)this.setSettings(settings);
   for(const name of collections){const data=legacy(name==='assets'?'note-assets/assets.json':name+'.json');if(data!==undefined){if(!Array.isArray(data))throw new Error(name+'.json is not an array.');this.replace(name,data);}}
   const cacheRoot=path.join(this.root,'cache');
   if(fs.existsSync(cacheRoot))for(const entry of fs.readdirSync(cacheRoot,{withFileTypes:true})){
    if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
    const file=path.join(cacheRoot,entry.name,'final.json');
    if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink())throw new Error('Linked transcript cache cannot be migrated.');this.putTranscript(entry.name,JSON.parse(fs.readFileSync(file,'utf8')));}
   }
   this.connection.exec('PRAGMA user_version=2');
  });
 }
 private migrateCareer(){
  this.transaction(()=>{
   this.connection.exec(`CREATE TABLE IF NOT EXISTS career_profiles (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)), private_data TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS career_applications (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES career_profiles(id) ON DELETE CASCADE, data TEXT NOT NULL CHECK(json_valid(data)));
    CREATE INDEX IF NOT EXISTS career_application_profile ON career_applications(profile_id);
    CREATE INDEX IF NOT EXISTS career_application_date ON career_applications(
      profile_id,json_extract(data,'$.date'),id,json_extract(data,'$.archived'),json_extract(data,'$.excluded'),
      json_extract(data,'$.title'),json_extract(data,'$.company'),json_extract(data,'$.url'),json_extract(data,'$.createdAt'),json_extract(data,'$.stack'));
    CREATE TABLE IF NOT EXISTS career_documents (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES career_profiles(id) ON DELETE CASCADE, application_id TEXT NOT NULL REFERENCES career_applications(id) ON DELETE CASCADE, data TEXT NOT NULL CHECK(json_valid(data)));
    CREATE INDEX IF NOT EXISTS career_document_profile ON career_documents(profile_id);
    CREATE TABLE IF NOT EXISTS career_templates (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES career_profiles(id) ON DELETE CASCADE, data TEXT NOT NULL CHECK(json_valid(data)));
    CREATE TABLE IF NOT EXISTS career_settings (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS career_secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version=3;`);
  });
 }
 list<T>(name:Collection):T[]{
  if(!collections.includes(name))throw new Error('Unknown collection.');
  const rows=this.connection.prepare(`SELECT id,data FROM ${name} ORDER BY position`).all();
  const tagged=name==='jobs'||name==='recordings'||name==='notes';
  const tags=tagged?this.connection.prepare(`SELECT tag FROM ${name}_tags WHERE owner_id=? ORDER BY position`):undefined;
  return rows.map(row=>{const value=JSON.parse(String(row.data)),values=tags?.all(row.id).map(item=>String(item.tag));return {...value,...(values&&(name!=='notes'||values.length)?{tags:values}:{})};});
 }
 replace(name:Collection,items:{id:string;tags?:string[];[key:string]:any}[]){
  if(!collections.includes(name))throw new Error('Unknown collection.');
  this.transaction(()=>{
   const ids=new Set(items.map(item=>item.id));
   if(ids.size!==items.length||items.some(item=>typeof item.id!=='string'||!item.id))throw new Error('Invalid or duplicate '+name+' IDs.');
   for(const row of this.connection.prepare(`SELECT id FROM ${name}`).all())if(!ids.has(String(row.id)))this.connection.prepare(`DELETE FROM ${name} WHERE id=?`).run(row.id);
   const upsert=this.connection.prepare(`INSERT INTO ${name}(id,position,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position,data=excluded.data WHERE position!=excluded.position OR data!=excluded.data`);
   const tagged=name==='jobs'||name==='recordings'||name==='notes';
   items.forEach((item,index)=>{
    const {tags,...value}=item;upsert.run(item.id,index,JSON.stringify(tagged?value:item));
    if(tagged){const current=this.connection.prepare(`SELECT tag FROM ${name}_tags WHERE owner_id=? ORDER BY position`).all(item.id).map(row=>String(row.tag));const next=[...new Set(tags||[])];
     if(JSON.stringify(current)!==JSON.stringify(next)){this.connection.prepare(`DELETE FROM ${name}_tags WHERE owner_id=?`).run(item.id);const insert=this.connection.prepare(`INSERT INTO ${name}_tags(owner_id,tag,position) VALUES(?,?,?)`);next.forEach((tag,i)=>insert.run(item.id,tag,i));}
    }
   });
  });
 }
 settings():unknown{const row=this.connection.prepare("SELECT data FROM settings WHERE key='app'").get();return row?JSON.parse(String(row.data)):undefined;}
 setSettings(value:unknown){this.connection.prepare("INSERT INTO settings(key,data) VALUES('app',?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(JSON.stringify(value));}
 transcript(key:string):unknown{const row=this.connection.prepare('SELECT data FROM transcripts WHERE cache_key=?').get(key);return row?JSON.parse(String(row.data)):undefined;}
 putTranscript(key:string,value:unknown){this.connection.prepare('INSERT INTO transcripts(cache_key,data) VALUES(?,?) ON CONFLICT(cache_key) DO UPDATE SET data=excluded.data').run(key,JSON.stringify(value));}
 deleteTranscript(key:string){this.connection.prepare('DELETE FROM transcripts WHERE cache_key=?').run(key);}
 clearTranscripts(){this.connection.exec('DELETE FROM transcripts');}
 close(){this.connection.close();}
}
