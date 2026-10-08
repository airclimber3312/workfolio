export class ProviderError extends Error {constructor(readonly status:number,readonly code:string,readonly retryAt?:number){super(status===401||code==='invalid_grant'?'Session expired. Reconnect this account.':status===429||['rateLimitExceeded','userRateLimitExceeded','quotaExceeded'].includes(code)?'Provider rate limit reached. Synchronization will retry automatically.':retryAt?'Provider temporarily unavailable. Synchronization will retry automatically.':`Provider request failed (${status}${code?', '+code:''}). Check permissions and account configuration.`);}}
export function retryDelay(value:string|null,now=Date.now()){if(!value)return undefined;const seconds=Number(value);return Number.isFinite(seconds)?Math.max(0,seconds*1000):Math.max(0,Date.parse(value)-now)||undefined;}
export async function requestJSON(url:string,init:RequestInit={},fetcher:typeof fetch=fetch):Promise<any>{
 for(let attempt=0;attempt<4;attempt++){
  let response:Response;try{response=await fetcher(url,{...init,redirect:'error',signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000)});}catch(error){if(init.signal?.aborted)throw new Error('Account operation canceled.');throw new Error('Provider is unreachable. Cached mail and calendar remain available offline.');}
  let body:any={};const text=await response.text();try{body=text?JSON.parse(text):{};}catch{if(response.ok)throw new Error('Provider returned an invalid response.');}
  if(response.ok)return body;
  const raw=typeof body.error==='string'?body.error:body.error?.errors?.[0]?.reason||body.error?.code||'',code=/^[a-zA-Z0-9_.-]{1,80}$/.test(raw)?raw:'';
  const throttled=response.status===429||(response.status===403&&['rateLimitExceeded','userRateLimitExceeded','quotaExceeded'].includes(code));
  if(throttled||([502,503,504].includes(response.status)&&['GET','HEAD'].includes(init.method||'GET'))){
   const delay=retryDelay(response.headers.get('retry-after'))??Math.min(60000,1000*2**attempt+Math.floor(Math.random()*300));
   if(attempt<3&&delay<=5000){await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{init.signal?.removeEventListener('abort',abort);resolve();},delay);const abort=()=>{clearTimeout(timer);reject(new Error('Account operation canceled.'));};if(init.signal?.aborted)abort();else init.signal?.addEventListener('abort',abort,{once:true});});continue;}
   throw new ProviderError(response.status,code,Date.now()+delay);
  }
  throw new ProviderError(response.status,code);
 }
 throw new Error('Provider request could not be completed.');
}
export class AuthenticatedHTTP {
 constructor(private base:string,private getToken:(force?:boolean)=>Promise<string>,private signal:AbortSignal,private fetcher:typeof fetch=fetch){}
 async request(endpoint:string,method='GET',body?:unknown):Promise<any>{
  const url=new URL(endpoint,this.base);if(url.origin!==new URL(this.base).origin||!url.pathname.startsWith(new URL(this.base).pathname)||url.username||url.password)throw new Error('Provider returned an unsafe pagination URL.');
  for(let attempt=0;attempt<2;attempt++)try{return await requestJSON(url.toString(),{method,signal:this.signal,headers:{Authorization:'Bearer '+await this.getToken(attempt===1),'Content-Type':'application/json',...(this.base.includes('graph.microsoft.com')?{Prefer:'outlook.body-content-type="text", outlook.timezone="UTC", IdType="ImmutableId"'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})},this.fetcher);}catch(error){if(attempt===0&&error instanceof ProviderError&&error.status===401)continue;throw error;}
 }
}
