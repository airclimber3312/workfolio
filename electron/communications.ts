import {shell,type BrowserWindow} from 'electron';
import {z} from 'zod';
import {accountSchema} from '../shared/workspace';
import type {Backend} from './backend';
import {CommunicationsStore} from './communications/store';
import {OSCredentialStore} from './communications/credentials';
import {providerConfig} from './communications/config';
import {OAuthManager} from './communications/oauth';
import {AccountManager} from './communications/accounts';
import {SynchronizationService} from './communications/sync';
import {ProfileAccountService,profileId} from './communications/profiles';
export function registerCommunications(handle:(channel:string,callback:(...args:any[])=>any)=>void,root:string,backend:Backend,window:()=>BrowserWindow|undefined){
 const update=(value:unknown)=>{const w=window();if(w&&!w.isDestroyed())w.webContents.send('update',value);};
 const store=new CommunicationsStore(root),config=providerConfig(root,process.env,undefined,value=>backend.protectSecret(value)),vault=new OSCredentialStore(root,value=>backend.protectSecret(value));
 const oauth=new OAuthManager(url=>shell.openExternal(url),()=>{const w=window();if(w&&!w.isDestroyed()){if(w.isMinimized())w.restore();w.show();w.focus();}},value=>backend.protectSecret(value));
 const manager=new AccountManager(store,vault,config,oauth,()=>update({accountsChanged:true}));manager.migrateLegacy(root);
 const sync=new SynchronizationService(manager,()=>update({communicationsChanged:true})),profiles=new ProfileAccountService(store,()=>update({accountsChanged:true}));
 const uuid=z.string().uuid(),optionalId=uuid.optional(),profile=profileId.optional();
 const mailQuery=z.object({accountId:optionalId,profileId:profile,offset:z.number().int().min(0).max(1000000).default(0),limit:z.number().int().min(1).max(100).default(50),search:z.string().max(300).default('')}).strict();
 const validateProfile=(id?:string)=>{if(id&&!profiles.list().some(p=>p.id===id))throw new Error('Profile not found.');};
 handle('account:setup',config.public);
 handle('oauth:applications',config.applications);
 handle('oauth:save',value=>{const result=config.save(value);update({accountsChanged:true});return result;});
 handle('oauth:check',value=>config.check(z.enum(['gmail','outlook']).parse(value)));
 handle('accounts',()=>manager.list());
 handle('account:connect',async value=>{const input=accountSchema.parse(value);validateProfile(input.profileId);const a=await manager.connect(input);void sync.one(a.id).catch(()=>{});return a;});
 handle('account:reconnect',async value=>{const id=uuid.parse(value),a=manager.get(id);await sync.pause(id);const result=await manager.connect({provider:a.provider,profileId:store.profileIds(id)[0]||'default'},id);void sync.one(id).catch(()=>{});return result;});
 handle('account:cancel',()=>manager.cancelConnection());
 handle('account:disconnect',value=>manager.disconnect(uuid.parse(value)));
 handle('account:sync',async value=>{const id=optionalId.parse(value);if(id)manager.get(id);await sync.sync(id);});
 handle('profiles',()=>profiles.list());
 handle('profile:create',value=>profiles.create(value));
 handle('profile:associate',(account,selected,linked)=>profiles.associate(uuid.parse(account),profileId.parse(selected),z.boolean().parse(linked)));
 handle('mail:page',value=>{const query=mailQuery.parse(value);if(query.accountId)manager.get(query.accountId);validateProfile(query.profileId);return store.mail(query.accountId,query.profileId,query.offset,query.limit,query.search);});
 handle('mail:list',value=>{const id=optionalId.parse(value);if(id)manager.get(id);return store.mail(id,undefined,0,50).messages;});
 handle('mail:read',async(value,messageId)=>{
  const id=uuid.parse(value),key=z.string().min(1).max(1000).parse(messageId);manager.get(id);const cached=store.message(id,key);
  try{const adapter=manager.adapter(id),message=await adapter.readMail(key);manager.get(id);store.cacheMessage(message);try{await adapter.markRead(key);manager.get(id);store.cacheMessage({...message,unread:false});update({communicationsChanged:true});return {...message,unread:false};}catch{return message;}}
  catch(error){manager.get(id);if(cached)return cached;throw error;}
 });
 handle('mail:send',async(value,toValue,subjectValue,bodyValue)=>{const id=uuid.parse(value),to=z.string().email().max(320).parse(toValue),subject=z.string().max(998).regex(/^[^\r\n]*$/).parse(subjectValue),body=z.string().max(1000000).parse(bodyValue);await manager.adapter(id).sendMail(to,subject,body);void sync.one(id).catch(()=>{});});
 handle('calendar:list',(startValue,endValue,accountValue,profileValue)=>{
  const start=z.string().datetime().parse(startValue),end=z.string().datetime().parse(endValue),id=optionalId.parse(accountValue),selected=profile.parse(profileValue);if(Date.parse(end)<=Date.parse(start)||Date.parse(end)-Date.parse(start)>730*86400000)throw new Error('Choose a calendar range of at most two years.');if(id)manager.get(id);validateProfile(selected);sync.ensureRange(start,end,id);return store.calendar(start,end,id,selected);
 });
 handle('calendar:create',async(value,eventValue)=>{const id=uuid.parse(value),event=z.object({title:z.string().trim().min(1).max(300),start:z.string().datetime(),end:z.string().datetime(),location:z.string().max(1000)}).strict().parse(eventValue);if(Date.parse(event.end)<=Date.parse(event.start))throw new Error('End must follow start.');await manager.adapter(id).createEvent(event);const date=new Date(event.start);await sync.one(id,{start:new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),-7)).toISOString(),end:new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+2,7)).toISOString()});});
 let shutdown:Promise<void>|undefined;
 return {shutdown:()=>shutdown||=sync.stop().finally(()=>store.close())};
}
