import {describe,it,expect,vi,afterEach} from 'vitest';
import {registerModelLibrary} from '../../electron/features/models/register';
import type {Backend} from '../../electron/infrastructure/backend';
import type {LocalNoteRuntime} from '../../electron/features/notes/localRuntime';
afterEach(()=>vi.unstubAllGlobals());
function setup(installed:string[]=[],options:Parameters<typeof registerModelLibrary>[5]={}){
 const handlers=new Map<string,(...args:any[])=>any>();
 const backend={request:vi.fn(async()=>[])};
 const notes={request:vi.fn(async(_action:string,data:any)=>{installed.push(data.model.slice(7)+':latest');return {installed:true};})};
 const runtime={ensure:vi.fn(async()=>{})};
 vi.stubGlobal('fetch',vi.fn(async(url:any,options:any)=>{if(String(url).endsWith('/delete')){const name=JSON.parse(options.body).model;for(let index=installed.length-1;index>=0;index--)if(installed[index]===name||installed[index]===name+':latest')installed.splice(index,1);}return {ok:true,json:async()=>({models:installed.map(name=>({name}))})};}));
 registerModelLibrary((name,handler)=>handlers.set(name,handler),backend as unknown as Backend,notes as unknown as Backend,runtime as unknown as LocalNoteRuntime,()=> 'test-only-token',options);
 return {handlers,backend,notes,runtime,installed};
}
describe('Central model management',()=>{
 it('marks installed local models and skips repeat downloads',async()=>{const {handlers,notes}=setup(['phi4-mini:latest']);const library=await handlers.get('models:library')!();expect(library.find((m:any)=>m.id==='notes:ollama:phi4-mini').installed).toBe(true);await handlers.get('models:download')!('notes:ollama:phi4-mini');expect(notes.request).not.toHaveBeenCalled();});
 it('rejects unsupported local names before a model pull',async()=>{const {handlers,notes}=setup();await expect(handlers.get('models:download')!('notes:ollama:remote-cloud')).rejects.toThrow();expect(notes.request).not.toHaveBeenCalled();});
 it('shares a pending download for repeated requests',async()=>{const {handlers,notes,installed}=setup();let finish!:()=>void;notes.request.mockImplementation(()=>new Promise(resolve=>{finish=()=>{installed.push('phi4-mini:latest');resolve({installed:true});};}));const download=handlers.get('models:download')!;const first=download('notes:ollama:phi4-mini'),second=download('notes:ollama:phi4-mini');await vi.waitFor(()=>expect(notes.request).toHaveBeenCalledTimes(1));finish();await Promise.all([first,second]);expect(notes.request).toHaveBeenCalledTimes(1);});
 it('cancels deletion without mutating any model',async()=>{const {handlers,backend}=setup(['phi4-mini:latest'],{confirmRemove:async()=>false});await expect(handlers.get('models:remove')!('notes:ollama:phi4-mini')).resolves.toBeNull();expect(backend.request).not.toHaveBeenCalledWith('modelRemove',expect.anything());expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/delete'),expect.anything());});
 it('uses validated local engine deletion after confirmation',async()=>{const afterRemove=vi.fn();const {handlers}=setup(['phi4-mini:latest'],{confirmRemove:async()=>true,afterRemove});await handlers.get('models:remove')!('notes:ollama:phi4-mini');expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:11434/api/delete',expect.objectContaining({method:'DELETE',body:JSON.stringify({model:'phi4-mini'})}));expect(afterRemove).toHaveBeenCalledOnce();});
 it('blocks deletion while recording or inference is in use',async()=>{const {handlers,backend}=setup([],{beforeRemove:()=>{throw new Error('Finish recording');},confirmRemove:async()=>true});await expect(handlers.get('models:remove')!('notes:qwen-0.5b')).rejects.toThrow('Finish recording');expect(backend.request).not.toHaveBeenCalled();});

 it('blocks new downloads while deletion resets idle inference',async()=>{let finish!:()=>void;const {handlers}=setup(['phi4-mini:latest'],{confirmRemove:async()=>true,afterRemove:()=>new Promise<void>(resolve=>{finish=resolve;})});const deleting=handlers.get('models:remove')!('notes:ollama:phi4-mini');await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));await expect(handlers.get('models:download')!('notes:qwen-0.5b')).rejects.toThrow('deletion');await expect(handlers.get('models:remove')!('notes:ollama:phi4-mini')).rejects.toThrow('model operations');finish();await deleting;});

});

it('does not report success if the prepared model is still absent from inventory',async()=>{const {handlers,notes}=setup();notes.request.mockImplementation(async()=>({installed:true}));await expect(handlers.get('models:download')!('notes:ollama:phi4-mini')).rejects.toThrow('not ready');});
