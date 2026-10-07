import {randomUUID} from 'node:crypto';
import type {z} from 'zod';
import {accountConfigurationSchema,accountSettingsSchema,connectAccountSchema,type AccountConfiguration} from '../../shared/accounts';
import type {Account,Row} from '../../shared/domain';
import {Repository} from '../workspace/repository';
import {Vault} from '../workspace/vault';
import {authorize,accessToken,jsonRequest,ProviderError} from './oauth';
import {GoogleAdapter} from './google';
import {MicrosoftAdapter} from './microsoft';
import {YahooAdapter} from './yahoo';
export class ProviderService{
 private running=new Map<string,Promise<void>>();private connecting=new Set<string>();private timer:NodeJS.Timeout;private stopped=false;
 private configurationTail:Promise<unknown>=Promise.resolve();
 constructor(private repo:Repository,private vault:Vault,private changed:()=>void,private log:(message:string)=>void){
  this.timer=setInterval(()=>void this.tick().catch(e=>this.log('Account scheduling: '+this.vault.redact(String(e)))),30000);this.timer.unref();
 }
 async configuration():Promise<AccountConfiguration>{const value=(await this.repo.get('settings','provider-configuration'))?.value||{};return{googleClientId:value.googleClientId||'',microsoftClientId:value.microsoftClientId||'',googleSecretConfigured:!!value.googleSecretRef};}
 saveConfiguration(input:z.infer<typeof accountConfigurationSchema>):Promise<AccountConfiguration>{const parsed=accountConfigurationSchema.parse(input);
  const operation=this.configurationTail.then(async()=>{const previous=(await this.repo.get('settings','provider-configuration'))?.value||{};let ref=previous.googleSecretRef;
   if(parsed.clearGoogleClientSecret){if(ref)this.vault.remove(ref);ref=undefined;}
   if(parsed.googleClientSecret?.trim()){ref=this.vault.put({clientSecret:parsed.googleClientSecret.trim()},ref);}
   await this.repo.save('settings',{id:'provider-configuration',value:{googleClientId:parsed.googleClientId,microsoftClientId:parsed.microsoftClientId,googleSecretRef:ref}});this.changed();return this.configuration();
  });this.configurationTail=operation.catch(()=>{});return operation;
 }
 async accounts(){const rows=await this.repo.list('accounts',{limit:500});return rows.map(({credentialRef,...account})=>account) as Account[];}
 async connect(value:z.infer<typeof connectAccountSchema>):Promise<Account>{const input=connectAccountSchema.parse(value),lock=input.id||input.provider+':'+(input.email||'');if(this.connecting.has(lock))throw Error('Sign-in is already in progress.');this.connecting.add(lock);let ref:string|undefined,committed=false;
  try{const previous=input.id?await this.repo.get('accounts',input.id):null;if(input.id&&!previous)throw Error('Account no longer exists.');if(previous&&previous.provider!==input.provider)throw Error('Reconnect using the existing provider.');
   ref=randomUUID();let email=input.email||'',displayName=email;
   if(input.provider==='yahoo'){if(!email||!input.password)throw Error('Enter your Yahoo email and app password.');this.vault.put({provider:'yahoo',password:input.password},ref);await new YahooAdapter(this.repo,{id:randomUUID(),provider:'yahoo',email} as Account,input.password).verify();}
   else{const stored=(await this.repo.get('settings','provider-configuration'))?.value||{},clientId=input.provider==='google'?stored.googleClientId:stored.microsoftClientId;if(!clientId)throw Error('Save the '+(input.provider==='google'?'Google':'Microsoft')+' client ID in Accounts first.');
    const secret=input.provider==='google'&&stored.googleSecretRef?this.vault.get(stored.googleSecretRef).clientSecret:undefined;const token=await authorize(input.provider,clientId,secret,this.vault,ref);
    const profile=await jsonRequest(input.provider==='google'?'https://www.googleapis.com/oauth2/v2/userinfo':'https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName',token);email=input.provider==='google'?profile.email:profile.mail||profile.userPrincipalName;displayName=profile.name||profile.displayName||email;
   }
   if(!email)throw Error('The provider did not return an email address.');email=email.toLowerCase();if(previous&&email!==previous.email.toLowerCase())throw Error('Sign in with '+previous.email+' to reconnect this account.');
   const existing=previous||(await this.repo.list('accounts',{limit:500})).find(a=>a.provider===input.provider&&a.email.toLowerCase()===email);
   const account=await this.repo.save('accounts',{...(existing||{}),id:existing?.id||randomUUID(),provider:input.provider,email,displayName:existing?.displayName||displayName,profileId:input.profileId??existing?.profileId??null,syncEnabled:true,syncInterval:existing?.syncInterval??5,syncState:'connected',credentialRef:ref,error:'',metadata:{...(existing?.metadata||{}),initialMailWindow:input.provider==='google'?'90 days':input.provider==='yahoo'?'200 messages per folder':'All folders'}}) as Account;
   await this.repo.batch([{entity:'email_accounts',value:{id:account.id,profileId:account.profileId}},{entity:'calendar_accounts',value:{id:account.id,profileId:account.profileId}}]);committed=true;if(existing?.credentialRef)this.vault.remove(existing.credentialRef);this.changed();void this.sync(account.id).catch(()=>{});const {credentialRef,...publicAccount}=account;return publicAccount as Account;
  }finally{this.connecting.delete(lock);if(ref&&!committed)this.vault.remove(ref);}
 }
 async adapter(account:Account){if(!account.credentialRef)throw Error('Reconnect this account first.');if(account.provider==='yahoo')return new YahooAdapter(this.repo,account,this.vault.get(account.credentialRef).password);const token=await accessToken(account.credentialRef,this.vault);if(account.provider==='google')return new GoogleAdapter(this.repo,account,token);if(account.provider==='microsoft')return new MicrosoftAdapter(this.repo,account,token);throw Error('Unsupported account provider.');}
 sync(id:string):Promise<void>{if(this.running.has(id))return this.running.get(id)!;const operation=this.performSync(id);this.running.set(id,operation);void operation.finally(()=>this.running.delete(id)).catch(()=>{});return operation;}
 private async performSync(id:string){const account=await this.repo.get('accounts',id) as Account|null;if(!account)throw Error('Account not found.');await this.repo.save('accounts',{...account,syncState:'syncing',error:'',metadata:{...account.metadata,lastAttemptTime:new Date().toISOString()}});this.changed();
  try{const adapter=await this.adapter(account);const errors:string[]=[];try{await adapter.syncMail();}catch(e){errors.push('Mail: '+this.vault.redact((e as Error).message));}try{await adapter.syncCalendar();}catch(e){errors.push('Calendar: '+this.vault.redact((e as Error).message));}if(errors.length)throw Error(errors.join(' '));
   const current=await this.repo.get('accounts',id);if(current)await this.repo.save('accounts',{...current,lastSyncTime:new Date().toISOString(),syncState:current.syncEnabled?'connected':'paused',error:''});this.log('Synced '+account.provider+' account.');
  }catch(error){const current=await this.repo.get('accounts',id);if(current){const message=this.vault.redact((error as Error).message);await this.repo.save('accounts',{...current,syncState:error instanceof ProviderError&&[401,403].includes(error.status)||/authorization|reconnect/i.test(message)?'authorization-required':'error',error:message});this.log('Account sync failed: '+message);}throw error;}finally{this.changed();}
 }
 async settings(input:z.infer<typeof accountSettingsSchema>){const parsed=accountSettingsSchema.parse(input),current=await this.repo.get('accounts',parsed.id);if(!current)throw Error('Account not found.');await this.repo.save('accounts',{...current,...parsed});this.changed();}
 async action(id:string,action:'sync'|'pause'|'resume'|'remove'){const account=await this.repo.get('accounts',id);if(!account)throw Error('Account not found.');if(action==='sync')return this.sync(id);
  if(action==='remove'){if(this.running.has(id))throw Error('Wait for account sync to finish before removing it.');await this.repo.remove('accounts',id);if(account.credentialRef)this.vault.remove(account.credentialRef);}
  else{await this.repo.save('accounts',{...account,syncEnabled:action==='resume',syncState:action==='resume'?'connected':'paused'});if(action==='resume')void this.sync(id).catch(()=>{});}
  this.changed();
 }
 private async tick(){if(this.stopped)return;for(const account of await this.repo.list('accounts',{limit:500})){if(account.syncEnabled&&account.syncInterval>0&&account.syncState!=='authorization-required'&&!this.running.has(account.id)&&Date.now()-Date.parse(account.metadata?.lastAttemptTime||account.lastSyncTime||'1970-01-01')>=account.syncInterval*60000)void this.sync(account.id).catch(()=>{});}}
 async close(){this.stopped=true;clearInterval(this.timer);await Promise.allSettled([...this.running.values()]);}
}
