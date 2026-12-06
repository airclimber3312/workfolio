import {afterEach,expect,it,vi} from 'vitest';
vi.mock('electron',()=>({safeStorage:{}}));
import {CloudNotes} from '../../electron/features/notes/cloud';
import {noteModelSchema,noteModels} from '../../shared/noteModels';
import {liveModels} from '../../shared/liveModels';
const setup=()=>{const secrets=new Map<string,string>();const repo={secret:(key:string)=>secrets.get(key)||'',hasSecret:(key:string)=>secrets.has(key),setSecret:(key:string,value:string)=>secrets.set(key,value),removeSecret:(key:string)=>secrets.delete(key)};return {cloud:new CloudNotes(repo as any),secrets};};
afterEach(()=>vi.unstubAllGlobals());
it.each([
  ['poe', {current_point_balance: 0}, 0, 'https://api.poe.com/usage/current_balance'],
  ['openrouter', {data: {limit_remaining: 1.2345}}, 1.2345, 'https://openrouter.ai/api/v1/key'],
  ['openrouter', {data: {limit_remaining: null}}, null, 'https://openrouter.ai/api/v1/key'],
] as const)('reads the saved %s balance', async (provider, body, expected, url) => {
  const {cloud} = setup();
  cloud.save({provider, key:'saved-key'});
  const fetcher = vi.fn(async () => Response.json(body));
  vi.stubGlobal('fetch', fetcher);
  expect(await cloud.balance(provider)).toBe(expected);
  expect(fetcher).toHaveBeenCalledWith(url, expect.objectContaining({
    headers: expect.objectContaining({Authorization:'Bearer saved-key'}), redirect:'error',
  }));
});
it('treats missing balance data as an error', async () => {
  const {cloud} = setup();
  cloud.save({provider:'openrouter', key:'saved-key'});
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({data:{}})));
  await expect(cloud.balance('openrouter')).rejects.toThrow('Balance unavailable');
});
it('offers the requested local models and accepts cloud model IDs without accepting arbitrary endpoints',()=>{
 expect(noteModels.map(m=>m.id)).toEqual(['ollama:phi4-mini','ollama:phi4:14b']);
 expect(liveModels.map(m=>m.id)).toEqual(['nemotron-streaming']);
 expect(noteModelSchema.safeParse('openrouter:anthropic/claude-sonnet').success).toBe(true);
 expect(noteModelSchema.safeParse('https://example.com/model').success).toBe(false);
});
it.each(['poe','openai','openrouter','claude'])('uses %s credentials and its expected request format',async provider=>{
 const {cloud,secrets}=setup();cloud.save({provider,key:'test-secret'});
 const fetcher=vi.fn(async()=>new Response(JSON.stringify(provider==='claude'?{content:[{type:'text',text:'Draft'}]}:{choices:[{message:{content:'Draft'}}]})));
 vi.stubGlobal('fetch',fetcher);
 expect(await cloud.generate({model:provider+':test-model',text:'Source text',action:'summary'})).toEqual({text:'Draft',provider});
 expect(secrets.has(provider==='poe'?'poe':'notes:'+provider)).toBe(true);
 const [url,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit],body=JSON.parse(String(init.body));
 expect(url).toContain(provider==='claude'?'/messages':'/chat/completions');
 expect(body.model).toBe('test-model');
 expect(JSON.stringify(body)).not.toContain('test-secret');
 expect(init.headers).toMatchObject(provider==='claude'?{'x-api-key':'test-secret'}:{Authorization:'Bearer test-secret'});
 if(provider==='openai'){expect(body.max_completion_tokens).toBe(8192);expect(body.max_tokens).toBeUndefined();}
 if(provider==='claude')expect(body.system).toContain('meeting assistant');
});
it('rejects unconfigured providers and filters image-only models',async()=>{
 const {cloud}=setup();await expect(cloud.generate({model:'openai:test',text:'Source'})).rejects.toThrow('API key');
 cloud.save({provider:'openai',key:'test'});
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({data:[{id:'gpt-chat'},{id:'gpt-image-1'},{id:'gpt-audio'},{id:'text-embedding'}]}))));
 expect(await cloud.models('openai')).toEqual(['openai:gpt-chat']);
 expect(cloud.status().find(p=>p.provider==='openai')?.configured).toBe(true);
 cloud.save({provider:'openai',remove:true});expect(cloud.status().find(p=>p.provider==='openai')?.configured).toBe(false);
});
