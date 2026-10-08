import http from 'node:http';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {requestJSON,ProviderError} from './http';
import type {OAuthConfig,Credential} from './types';
const tokenSchema=z.object({access_token:z.string().min(1).max(30000),token_type:z.string(),refresh_token:z.string().min(1).max(30000).optional(),expires_in:z.coerce.number().positive(),scope:z.string().optional()});
export class OAuthManager {
 private pending=new Set<AbortController>();
 constructor(private openBrowser:(url:string)=>Promise<void>,private focus:()=>void,private protect:(value:string)=>void,private fetcher:typeof fetch=fetch){}
 async exchange(config:OAuthConfig,params:Record<string,string>,previous?:Credential,signal?:AbortSignal):Promise<Credential>{
  const raw=await requestJSON(config.token,{method:'POST',signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:config.clientId,...(config.clientSecret?{client_secret:config.clientSecret}:{}),...params}).toString()},this.fetcher);
  const parsed=tokenSchema.safeParse(raw);if(!parsed.success||parsed.data.token_type.toLowerCase()!=='bearer')throw new Error('Provider returned an invalid OAuth token response.');const t=parsed.data;
  for(const value of [t.access_token,t.refresh_token,config.clientSecret])if(value)this.protect(value);
  const scopes=t.scope?.split(/\s+/).filter(Boolean)||previous?.scopes||[];
  // Do not infer granted permissions when a provider omits the scope response; API errors remain authoritative.
  if(t.scope){const granted=new Set(scopes.map(s=>s.replace('https://graph.microsoft.com/','').toLowerCase()));const missing=config.scopes.filter(s=>!['openid','email','offline_access'].includes(s)&&!granted.has(s.toLowerCase()));if(missing.length)throw new Error('Required mail/calendar permissions were not granted. Reconnect and approve the requested permissions.');}
  return {clientId:config.clientId,clientSecret:config.clientSecret,accessToken:t.access_token,refreshToken:t.refresh_token||previous?.refreshToken,expiresAt:Date.now()+t.expires_in*1000,scopes};
 }
 async authorize(config:OAuthConfig,email?:string,outerSignal?:AbortSignal):Promise<Credential>{
  const controller=new AbortController();this.pending.add(controller);const cancel=()=>controller.abort();outerSignal?.addEventListener('abort',cancel,{once:true});if(outerSignal?.aborted)controller.abort();
  const state=randomBytes(32).toString('base64url'),verifier=randomBytes(64).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');this.protect(verifier);
  let redirectUri='',settled=false,resolveCode!:(code:string)=>void,rejectCode!:(error:Error)=>void;
  const codePromise=new Promise<string>((resolve,reject)=>{resolveCode=resolve;rejectCode=reject;});void codePromise.catch(()=>{});
  const server=http.createServer((req,res)=>{
   res.setHeader('Content-Type','text/plain; charset=utf-8');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
   let url:URL;try{url=new URL(req.url||'/',redirectUri);}catch{res.writeHead(400).end('Invalid callback.');return;}
   const got=url.searchParams.getAll('state'),expectedHost=new URL(redirectUri).host;
   if(settled||req.method!=='GET'||req.headers.host!==expectedHost||url.origin!==new URL(redirectUri).origin||url.pathname!=='/oauth/callback'||got.length!==1||Buffer.byteLength(got[0])!==Buffer.byteLength(state)||!timingSafeEqual(Buffer.from(got[0]),Buffer.from(state))){res.writeHead(400).end('Invalid sign-in response.');return;}
   const codes=url.searchParams.getAll('code'),errors=url.searchParams.getAll('error');
   if((codes.length!==1||!codes[0]||codes[0].length>10000||errors.length)&&errors.length!==1){res.writeHead(400).end('Invalid sign-in response.');return;}
   settled=true;this.focus();
   if(errors.length){res.end('Sign-in was denied. Return to Workfolio.');rejectCode(new Error('Sign-in was canceled or denied.'));}
   else {res.end('Authorization received. Return to Workfolio while the account connection completes.');this.protect(codes[0]);resolveCode(codes[0]);}
  });
  const aborted=()=>rejectCode(new Error('Sign-in canceled.'));controller.signal.addEventListener('abort',aborted,{once:true});const timer=setTimeout(()=>controller.abort(),300000);
  try{
   if(controller.signal.aborted)throw new Error('Sign-in canceled.');await new Promise<void>((resolve,reject)=>{server.once('error',()=>reject(new Error('Could not open a secure local OAuth callback.')));server.listen(0,'127.0.0.1',resolve);});
   const port=(server.address() as {port:number}).port;redirectUri=`http://${config.redirectHost}:${port}/oauth/callback`;
   const url=new URL(config.authorize);url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:redirectUri,response_type:'code',response_mode:'query',scope:config.scopes.join(' '),state,code_challenge:challenge,code_challenge_method:'S256',...(email?{login_hint:email}:{}),...(config.provider==='gmail'?{access_type:'offline',prompt:'consent select_account'}:{prompt:'select_account'})}).toString();
   await this.openBrowser(url.toString());const code=await codePromise;return await this.exchange(config,{grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier},undefined,controller.signal);
  }finally{clearTimeout(timer);outerSignal?.removeEventListener('abort',cancel);controller.signal.removeEventListener('abort',aborted);this.pending.delete(controller);server.closeAllConnections();server.close();}
 }
 refresh(config:OAuthConfig,credential:Credential,signal?:AbortSignal){if(!credential.refreshToken)throw new ProviderError(401,'invalid_grant');return this.exchange({...config,clientId:credential.clientId,clientSecret:credential.clientSecret},{grant_type:'refresh_token',refresh_token:credential.refreshToken,...(config.provider==='outlook'?{scope:config.scopes.join(' ')}:{})},credential,signal);}
 async revoke(config:OAuthConfig,credential:Credential){if(!config.revoke)return false;await requestJSON(config.revoke,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:credential.refreshToken||credential.accessToken}).toString()},this.fetcher);return true;}
 cancel(){for(const c of this.pending)c.abort();}
}
