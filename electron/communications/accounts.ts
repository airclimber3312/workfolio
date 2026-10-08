import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {safeStorage} from 'electron';
import type {Account,AccountInput} from '../../shared/workspace';
import type {Credential,CredentialStore,OAuthConfig,ProviderAdapter,StoredAccount} from './types';
import {providerConfig} from './config';
import {OAuthManager} from './oauth';
import {AuthenticatedHTTP,ProviderError} from './http';
import {CommunicationsStore} from './store';
import {GoogleAdapter} from './providers/google';
import {MicrosoftAdapter} from './providers/microsoft';
import {YahooAdapter} from './providers/yahoo';
export class AccountManager {
 private controllers=new Map<string,AbortController>();private refreshes=new Map<string,Promise<string>>();private connection?:AbortController;private stopped=false;
 constructor(readonly store:CommunicationsStore,readonly vault:CredentialStore,readonly config:ReturnType<typeof providerConfig>,readonly oauth:OAuthManager,private changed:()=>void){}
 list():Account[]{return this.store.accounts().map(({subject,createdAt,retryDeferred,...a})=>({...a,connected:this.vault.has(a.id)&&!['reconnect','approval-required'].includes(a.syncStatus),profileIds:this.store.profileIds(a.id)}));}
 get(id:string){if(this.stopped)throw new Error('Account services are shutting down.');const a=this.store.account(id);if(!a)throw new Error('Account not found.');return a;}
 signal(id:string){let c=this.controllers.get(id);if(!c){c=new AbortController();this.controllers.set(id,c);}return c.signal;}
 private oauthConfig(a:StoredAccount,c?:Credential):OAuthConfig {return this.config.get(a.provider,c?.clientId);}
 update(id:string,change:Partial<StoredAccount>){if(this.stopped)return;const a=this.store.account(id);if(a){this.store.saveAccount({...a,...change});this.changed();}}
 async token(id:string,force=false):Promise<string>{
  const a=this.get(id),credential=this.vault.get(id);if(!credential)throw new ProviderError(401,'invalid_grant');
  if(!force&&credential.expiresAt>Date.now()+60000)return credential.accessToken;
  if(this.refreshes.has(id))return this.refreshes.get(id)!;
  const request=(async()=>{try{const next=await this.oauth.refresh(this.oauthConfig(a,credential),credential,this.signal(id));this.get(id);this.vault.set(id,next);return next.accessToken;}catch(error){if(error instanceof ProviderError&&(error.status===401||error.code==='invalid_grant'))this.update(id,{connected:false,syncStatus:'reconnect',lastError:error.message});throw error;}})();
  this.refreshes.set(id,request);try{return await request;}finally{this.refreshes.delete(id);}
 }
 adapter(id:string):ProviderAdapter{const a=this.get(id);if(a.provider==='yahoo')return new YahooAdapter().connect();const http=new AuthenticatedHTTP(a.provider==='gmail'?'https://www.googleapis.com/':'https://graph.microsoft.com/v1.0/',force=>this.token(id,force),this.signal(id));return a.provider==='gmail'?new GoogleAdapter(id,http):new MicrosoftAdapter(id,http);}
 async connect(input:AccountInput,reconnectId?:string):Promise<Account>{
  if(this.stopped)throw new Error('Account services are shutting down.');if(this.connection)throw new Error('Finish or cancel the current browser sign-in first.');const existing=reconnectId?this.get(reconnectId):undefined;
  if(input.provider==='yahoo')return new YahooAdapter().connect();const configuration=this.config.get(input.provider);const controller=new AbortController();this.connection=controller;
  try{
   const credential=await this.oauth.authorize(configuration,existing?.email||input.email,controller.signal);
   const http=new AuthenticatedHTTP(input.provider==='gmail'?'https://www.googleapis.com/':'https://graph.microsoft.com/v1.0/',async()=>credential.accessToken,controller.signal),adapter=input.provider==='gmail'?new GoogleAdapter('',http):new MicrosoftAdapter('',http);
   const identity=await adapter.identity(credential.accessToken,controller.signal);if(this.stopped||controller.signal.aborted)throw new Error('Account connection canceled.');
   if(existing&&(existing.provider!==input.provider||(!existing.subject.startsWith('legacy:')?existing.subject!==identity.subject:existing.email.toLowerCase()!==identity.email.toLowerCase())))throw new Error('Reconnect must use the same account. Use Add account to connect a different identity.');
   const duplicate=this.store.accounts().find(a=>a.provider===input.provider&&a.subject===identity.subject),id=existing?.id||duplicate?.id||randomUUID(),old=existing||duplicate;
   if(duplicate&&existing&&duplicate.id!==existing.id)throw new Error('This identity is already connected as another account.');
   const account:StoredAccount={id,provider:input.provider,email:identity.email,subject:identity.subject,createdAt:old?.createdAt||Date.now(),connected:true,syncStatus:'idle',lastSynced:old?.lastSynced,profileIds:[]};
   this.vault.set(id,credential);this.store.transaction(()=>{this.store.saveAccount(account);this.store.associate(id,input.profileId||'default',true);});this.changed();return this.list().find(a=>a.id===id)!;
  }finally{if(this.connection===controller)this.connection=undefined;}
 }
 cancelRequests(id:string){this.controllers.get(id)?.abort();this.controllers.delete(id);}
 cancelConnection(){this.connection?.abort();}
 async disconnect(id:string){const a=this.get(id);let credential:Credential|undefined;try{credential=this.vault.get(id);}catch{/* Local credential removal is still possible when a keychain is locked. */}
  this.controllers.get(id)?.abort();this.controllers.delete(id);this.store.removeAccount(id);this.vault.delete(id);this.changed();
  if(!credential||a.provider==='yahoo')return {revoked:false,notice:'Account disconnected and its local cache removed.'};
  try{const revoked=await this.oauth.revoke(this.oauthConfig(a,credential),credential);return {revoked,notice:revoked?'Account disconnected. Google authorization was revoked.':'Account disconnected. Microsoft permissions can also be removed in your Microsoft account or organization portal.'};}catch{return {revoked:false,notice:'Account disconnected locally. Provider revocation could not complete; remove app access in the provider account settings.'};}
 }
 migrateLegacy(root:string){
  const file=path.join(root,'accounts.enc');if(!fs.existsSync(file)||this.store.meta('legacy-accounts-imported'))return;
  if(!safeStorage.isEncryptionAvailable())return;
  let legacy:any[];try{legacy=JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));if(!Array.isArray(legacy))return;}catch{return;}
  for(const old of legacy){if(!['gmail','outlook','yahoo'].includes(old.provider)||typeof old.id!=='string'||!/^[-a-f0-9]{36}$/i.test(old.id)||typeof old.email!=='string')continue;if(this.store.account(old.id))continue;const usable=old.provider!=='yahoo'&&typeof old.accessToken==='string'&&typeof old.clientId==='string';if(usable)this.vault.set(old.id,{clientId:old.clientId,clientSecret:old.clientSecret,accessToken:old.accessToken,refreshToken:old.refreshToken,expiresAt:old.expiresAt||0,scopes:[]});this.store.saveAccount({id:old.id,email:old.email,provider:old.provider,subject:'legacy:'+old.id,createdAt:Date.now(),connected:usable,syncStatus:old.provider==='yahoo'?'approval-required':usable?'idle':'reconnect',lastError:old.provider==='yahoo'?'Legacy app-password connection is disabled. Yahoo OAuth approval is required.':undefined,profileIds:[]});this.store.associate(old.id,'default',true);}
  this.store.setMeta('legacy-accounts-imported','1');
  // Remove the superseded encrypted vault, including legacy Yahoo passwords, after durable migration.
  fs.rmSync(file);
 }
 stop(){this.stopped=true;this.cancelConnection();this.oauth.cancel();for(const c of this.controllers.values())c.abort();}
}
