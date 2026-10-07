import { createServer } from 'node:http';
import { randomBytes,createHash } from 'node:crypto';
import { shell } from 'electron';
import type { Vault } from '../workspace/vault';
export const scopes={google:['openid','email','https://www.googleapis.com/auth/gmail.modify','https://www.googleapis.com/auth/gmail.send','https://www.googleapis.com/auth/calendar'],microsoft:['openid','profile','offline_access','User.Read','Mail.ReadWrite','Mail.Send','Calendars.ReadWrite']};
const endpoints={google:{authorize:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token'},microsoft:{authorize:'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/common/oauth2/v2.0/token'}};
export class ProviderError extends Error{constructor(message:string,public status:number,public retryAfter=0){super(message);}}
export async function request(url:string,init:RequestInit={},hosts:string[]=['gmail.googleapis.com','www.googleapis.com','graph.microsoft.com','accounts.google.com','oauth2.googleapis.com','login.microsoftonline.com','caldav.calendar.yahoo.com']){
 const parsed=new URL(url);if(parsed.protocol!=='https:'||!hosts.includes(parsed.hostname))throw Error('Untrusted provider endpoint.');
 for(let attempt=0;attempt<4;attempt++){
  const response=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(45000)});
  if((response.status===429||response.status>=500)&&attempt<3&&['GET','HEAD','OPTIONS','PROPFIND','REPORT'].includes((init.method||'GET').toUpperCase())){const retry=Number(response.headers.get('retry-after'))||2**attempt;await new Promise(resolve=>setTimeout(resolve,Math.min(60,retry)*1000));continue;}
  if(!response.ok){const status=response.status;let message=status===401?'Account authorization expired. Please reconnect.':status===403?'This account did not grant the required permissions. Reconnect with mail/calendar access.':status===429?'The provider temporarily limited requests. Sync will retry automatically.':'Provider request failed ('+status+').';throw new ProviderError(message,status,Number(response.headers.get('retry-after'))||0);}
  return response;
 }
 throw Error('Provider unavailable.');
}
export async function jsonRequest(url:string,token:string,init:RequestInit={}){const response=await request(url,{...init,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...init.headers}});const text=await response.text();return text?JSON.parse(text):null;}
export async function authorize(provider:'google'|'microsoft',clientId:string,clientSecret:string|undefined,vault:Vault,ref:string){
 if(!clientId.trim())throw Error('Configure the provider client ID in Accounts first.');
 const verifier=randomBytes(48).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url'),state=randomBytes(32).toString('base64url');
 const server=createServer();
 let finish:(code:string)=>void=()=>{},fail:(e:Error)=>void=()=>{};
 const code=new Promise<string>((resolve,reject)=>{finish=resolve;fail=reject;});void code.catch(()=>{});
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
 const address=server.address() as {port:number};
 const redirect='http://'+(provider==='google'?'127.0.0.1':'localhost')+':'+address.port+'/oauth/callback';
 const timer=setTimeout(()=>{fail(Error('Sign-in timed out. Try connecting again.'));server.close();},300000);
 server.on('request',(req,res)=>{const url=new URL(req.url||'/',redirect);if(url.pathname!=='/oauth/callback'||url.searchParams.get('state')!==state){res.writeHead(403);res.end('Invalid authorization response.');return;}res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});res.end('Return to Workfolio. You may close this browser tab.');const error=url.searchParams.get('error');error?fail(Error('Account authorization was cancelled or denied.')):finish(url.searchParams.get('code')||'');});
 const params=new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:scopes[provider].join(' '),state,code_challenge:challenge,code_challenge_method:'S256',prompt:provider==='google'?'consent':'select_account',...(provider==='google'?{access_type:'offline'}:{})});
 try{await shell.openExternal(endpoints[provider].authorize+'?'+params);const authCode=await code;if(!authCode)throw Error('Authorization code was not returned.');const body=new URLSearchParams({client_id:clientId,code:authCode,code_verifier:verifier,redirect_uri:redirect,grant_type:'authorization_code',...(clientSecret?{client_secret:clientSecret}:{})});const response=await request(endpoints[provider].token,{method:'POST',body});const token:any=await response.json();vault.put({...token,clientId,clientSecret,provider,expiresAt:Date.now()+Number(token.expires_in||3600)*1000},ref);return token.access_token as string;}finally{clearTimeout(timer);server.closeAllConnections();server.close();}
}
const refreshes=new Map<string,Promise<string>>();
export async function accessToken(ref:string,vault:Vault):Promise<string>{
 const credential=vault.get(ref);if(credential.expiresAt>Date.now()+60000&&credential.access_token)return credential.access_token;
 if(refreshes.has(ref))return refreshes.get(ref)!;
 const refresh=(async()=>{if(!credential.refresh_token)throw new ProviderError('Account authorization expired. Please reconnect.',401);const provider=credential.provider as 'google'|'microsoft';const body=new URLSearchParams({client_id:credential.clientId,refresh_token:credential.refresh_token,grant_type:'refresh_token',...(credential.clientSecret?{client_secret:credential.clientSecret}:{}),...(provider==='microsoft'?{scope:scopes.microsoft.join(' ')}:{})});const response=await request(endpoints[provider].token,{method:'POST',body});const token:any=await response.json();vault.put({...credential,...token,expiresAt:Date.now()+Number(token.expires_in||3600)*1000},ref);return token.access_token as string;})();
 refreshes.set(ref,refresh);try{return await refresh;}finally{refreshes.delete(ref);}
}
