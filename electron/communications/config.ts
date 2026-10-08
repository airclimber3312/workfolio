import fs from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {z} from 'zod';
import {oauthApplicationSchema,type OAuthApplication} from '../../shared/workspace';
import {requestJSON} from './http';
import type {OAuthConfig,Provider} from './types';
const entry=z.object({clientId:z.string().max(500),clientSecret:z.string().max(1000).optional(),tenant:z.string().regex(/^[a-zA-Z0-9.-]+$/).default('common')});
const schema=z.object({google:entry.optional(),microsoft:entry.optional()});
export interface SecureConfigCodec {isEncryptionAvailable():boolean;getSelectedStorageBackend?():string;encryptString(value:string):Buffer;decryptString(value:Buffer):string}
export function providerConfig(root:string,env:NodeJS.ProcessEnv=process.env,codec?:SecureConfigCodec,protect:(value:string)=>void=()=>{}){
 const location=path.join(root,'oauth-config.json'),encrypted=path.join(root,'oauth-applications.enc');
 const secure=()=>{const storage:SecureConfigCodec=codec||require('electron').safeStorage;if(!storage.isEncryptionAvailable()||(process.platform==='linux'&&storage.getSelectedStorageBackend?.()==='basic_text'))throw new Error('OS-backed secure storage is unavailable. Unlock your keychain or keyring and retry.');return storage;};
 let file:z.infer<typeof schema>={},saved:z.infer<typeof schema>={};
 if(fs.existsSync(location))file=schema.parse(JSON.parse(fs.readFileSync(location,'utf8')));
 if(fs.existsSync(encrypted))saved=schema.parse(JSON.parse(secure().decryptString(fs.readFileSync(encrypted))));
 const effective=(provider:'gmail'|'outlook')=>{const key=provider==='gmail'?'google':'microsoft',fromSettings=saved[key],fromFile=file[key];const environment=provider==='gmail'?{clientId:env.WORKFOLIO_GOOGLE_CLIENT_ID,clientSecret:env.WORKFOLIO_GOOGLE_CLIENT_SECRET}:{clientId:env.WORKFOLIO_MICROSOFT_CLIENT_ID,tenant:env.WORKFOLIO_MICROSOFT_TENANT};const value=fromSettings||{clientId:environment.clientId||fromFile?.clientId||'',clientSecret:environment.clientSecret||fromFile?.clientSecret,tenant:environment.tenant||fromFile?.tenant||'common'};if(value.clientSecret)protect(value.clientSecret);return {...value,tenant:z.string().regex(/^[a-zA-Z0-9.-]+$/).parse(value.tenant||'common'),source:(fromSettings?'settings':environment.clientId?'environment':fromFile?'file':'none') as OAuthApplication['source']};};
 const get=(provider:Provider,existingClientId?:string):OAuthConfig=>{
  if(provider==='yahoo')throw new Error('Yahoo mail/calendar access requires approved developer permissions. This adapter is disabled.');
  const value=effective(provider),clientId=existingClientId||value.clientId;if(!clientId)throw new Error(`Configure ${provider==='gmail'?'Google':'Microsoft'} OAuth in Settings before connecting. See docs/account-setup.md.`);
  return provider==='gmail'?{provider,clientId,clientSecret:value.clientSecret,authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',revoke:'https://oauth2.googleapis.com/revoke',redirectHost:'127.0.0.1',scopes:['openid','email','https://www.googleapis.com/auth/gmail.modify','https://www.googleapis.com/auth/calendar.events','https://www.googleapis.com/auth/calendar.calendarlist.readonly']}:{provider,clientId,authorize:`https://login.microsoftonline.com/${value.tenant}/oauth2/v2.0/authorize`,token:`https://login.microsoftonline.com/${value.tenant}/oauth2/v2.0/token`,redirectHost:'localhost',scopes:['openid','email','offline_access','User.Read','Mail.ReadWrite','Mail.Send','Calendars.ReadWrite']};
 };
 const applications=():OAuthApplication[]=>['gmail','outlook'].map(p=>{const provider=p as 'gmail'|'outlook',v=effective(provider);return {provider,clientId:v.clientId,tenant:v.tenant,secretConfigured:!!v.clientSecret,source:v.source};});
 const save=(input:unknown)=>{
  // Register newly supplied secrets before validation so diagnostics cannot echo them.
  if(input&&typeof input==='object'&&'clientSecret' in input&&typeof input.clientSecret==='string')protect(input.clientSecret);
  const value=oauthApplicationSchema.parse(input),key=value.provider==='gmail'?'google':'microsoft',current=effective(value.provider);
  const clientSecret=value.provider==='gmail'&&!value.clearClientSecret?(value.clientSecret|| (value.clientId===current.clientId?current.clientSecret:undefined)):undefined;
  const next={...saved,[key]:{clientId:value.clientId,tenant:value.tenant,...(clientSecret?{clientSecret}:{})}},storage=secure(),temporary=encrypted+'.tmp';
  fs.mkdirSync(root,{recursive:true});try{fs.writeFileSync(temporary,storage.encryptString(JSON.stringify(schema.parse(next))),{mode:0o600});fs.renameSync(temporary,encrypted);saved=next;}finally{fs.rmSync(temporary,{force:true});}
  return applications();
 };
 const check=async(provider:'gmail'|'outlook',fetcher:typeof fetch=fetch)=>{
  const application=applications().find(a=>a.provider===provider)!;oauthApplicationSchema.parse({provider,clientId:application.clientId,tenant:application.tenant});const config=get(provider);
  if(provider==='gmail'&&!config.clientSecret)throw new Error('Add the Google Desktop application client secret before testing.');
  const storage=secure();const probe='Workfolio OAuth configuration check';if(storage.decryptString(storage.encryptString(probe))!==probe)throw new Error('Secure storage verification failed.');
  const server=createServer();try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}finally{server.close();}
  const metadata=await requestJSON(provider==='gmail'?'https://accounts.google.com/.well-known/openid-configuration':`https://login.microsoftonline.com/${effective(provider).tenant}/v2.0/.well-known/openid-configuration`,{signal:AbortSignal.timeout(15000)},fetcher);
  if(metadata.authorization_endpoint!==config.authorize||metadata.token_endpoint!==config.token)throw new Error('Provider discovery returned unexpected OAuth endpoints. Check the tenant configuration.');
  return {checkedAt:Date.now(),message:'Configuration format, provider endpoints, localhost callback, and OS-backed secure storage passed. Use Test sign-in to verify your registered application and consent permissions in the browser.'};
 };
 return {get,applications,save,check,public:()=>applications().map(a=>({provider:a.provider as Provider,configured:!!a.clientId,available:!!a.clientId,reason:a.clientId?'':'OAuth application is not configured.'})).concat([{provider:'yahoo',configured:false,available:false,reason:'Restricted mail/calendar permissions and a provider-approved desktop OAuth redirect are required.'}])};
}
