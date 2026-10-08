import {AccountManager} from './accounts';
import {ProviderError} from './http';
export class MailSyncService {
 constructor(private manager:AccountManager){}
 async sync(id:string){const adapter=this.manager.adapter(id),changes=await adapter.syncMail(this.manager.store.cursor(id,'mail'));this.manager.get(id);this.manager.store.applyMail(id,changes);}
}
export class CalendarSyncService {
 constructor(private manager:AccountManager){}
 async sync(id:string,start:string,end:string){const events=await this.manager.adapter(id).calendar(start,end);this.manager.get(id);this.manager.store.cacheCalendar(id,start,end,events);}
}
export class SynchronizationService {
 private mail:MailSyncService;private calendar:CalendarSyncService;private pending=new Map<string,Promise<void>>();private stopped=false;private paused=new Set<string>();private timer:ReturnType<typeof setInterval>;private startup:ReturnType<typeof setTimeout>;
 constructor(private manager:AccountManager,private changed:()=>void){this.mail=new MailSyncService(manager);this.calendar=new CalendarSyncService(manager);this.timer=setInterval(()=>void this.background(),30000);this.timer.unref();this.startup=setTimeout(()=>void this.background(),3000);this.startup.unref();}
 private defaultRange(){const today=new Date(),now=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate());return {start:new Date(now-60*86400000).toISOString(),end:new Date(now+365*86400000).toISOString()};}
 private eligible(id:string,force=false){const a=this.manager.get(id);return !this.paused.has(id)&&a.provider!=='yahoo'&&a.connected&&a.syncStatus!=='reconnect'&&(!a.retryAt||a.retryAt<=Date.now()||(force&&!a.retryDeferred));}
 private async background(){if(this.stopped)return;for(const a of this.manager.store.accounts())if(!this.pending.has(a.id)&&this.eligible(a.id)&&(!a.lastSynced||a.lastSynced<Date.now()-300000))void this.one(a.id).catch(()=>{});}
 async one(id:string,range?:{start:string;end:string},force=false):Promise<void>{
  if(this.stopped)return;const a=this.manager.get(id);if(!this.eligible(id,force))return;
  const previous=this.pending.get(id);if(previous){if(!range)return previous;await previous;if(this.stopped||!this.manager.store.account(id))return;return this.one(id,range,force);}
  const task=(async()=>{
   this.manager.update(id,{syncStatus:'syncing',lastError:undefined,retryAt:undefined,retryDeferred:false});let failure:unknown;
   if(!range)try{await this.mail.sync(id);}catch(error){failure=error;}
   if(!this.paused.has(id))try{const value=range||this.defaultRange();await this.calendar.sync(id,value.start,value.end);}catch(error){failure=failure||error;}
   if(this.stopped||this.paused.has(id)||!this.manager.store.account(id))return;
   if(failure){const error=failure as Error;this.manager.update(id,{syncStatus:failure instanceof ProviderError&&(failure.status===401||failure.code==='invalid_grant')?'reconnect':/unreachable|offline/i.test(error.message)?'offline':'error',lastError:error.message.slice(0,300),retryAt:failure instanceof ProviderError?failure.retryAt:Date.now()+60000,retryDeferred:failure instanceof ProviderError&&!!failure.retryAt});}
   else this.manager.update(id,{syncStatus:'synced',lastSynced:range?this.manager.get(id).lastSynced:Date.now(),lastError:undefined,retryAt:undefined});this.changed();
  })();this.pending.set(id,task);try{await task;}finally{if(this.pending.get(id)===task)this.pending.delete(id);}
 }
 async sync(id?:string,range?:{start:string;end:string}){const ids=id?[id]:this.manager.store.accounts().filter(a=>a.connected&&a.provider!=='yahoo').map(a=>a.id);await Promise.allSettled(ids.map(value=>this.one(value,range,true)));}
 ensureRange(start:string,end:string,id?:string){if(this.stopped)return;for(const a of this.manager.store.accounts().filter(a=>!id||a.id===id)){const cursor=this.manager.store.cursor(a.id,'calendar:'+JSON.stringify([start,end]));if((!cursor||Number(cursor)<Date.now()-300000)&&!this.pending.has(a.id))void this.one(a.id,{start,end}).catch(()=>{});}}
 async pause(id:string){this.paused.add(id);this.manager.cancelRequests(id);try{await this.pending.get(id);}finally{this.paused.delete(id);if(!this.stopped&&this.manager.store.account(id)?.syncStatus==='syncing')this.manager.update(id,{syncStatus:'idle'});}}
 async stop(){this.stopped=true;clearInterval(this.timer);clearTimeout(this.startup);this.manager.stop();await Promise.allSettled(this.pending.values());}
}
