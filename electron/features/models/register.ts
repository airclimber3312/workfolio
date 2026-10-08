import {noteModels,noteModelSchema} from '../../../shared/noteModels';
import type {LibraryModel} from '../../../shared/modelLibrary';
import type {Backend} from '../../infrastructure/backend';
import type {LocalNoteRuntime} from '../notes/localRuntime';
import {z} from 'zod';

export function registerModelLibrary(handle:(channel:string,callback:(...args:any[])=>any)=>void,backend:Backend,notes:Backend,runtime:LocalNoteRuntime,token:()=>string) {
  const downloads=new Map<string,Promise<unknown>>();
  const inventory=async():Promise<LibraryModel[]>=>{
    const models:LibraryModel[]=await backend.request('modelLibrary');
    let installed:string[]=[],detail='Download from Models to set up the local engine.';
    try {
      await runtime.ensure(false);
      const response=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw new Error('Local model inventory unavailable.');
      const data=await response.json() as {models?:{name:string}[]};installed=(data.models||[]).map(m=>m.name);detail='Local Ollama engine';
    }catch { /* An absent engine is normal before the first explicit download. */ }
    models.push(...noteModels.filter(m=>m.id.startsWith('ollama:')).map(m=>({id:'notes:'+m.id,name:m.id,category:'notes' as const,installed:installed.some(name=>name===m.id.slice(7)||name===m.id.slice(7)+':latest'),detail,manual:m.id==='ollama:llama4:scout'})));
    return models;
  };
  handle('models:library',inventory);
  handle('models:download',async value=>{
    const id=z.string().max(200).parse(value);
    if(downloads.has(id))return downloads.get(id);
    const action=(async()=>{
      if((await inventory()).some(model=>model.id===id&&model.installed))return inventory();
      if(id.startsWith('notes:ollama:')) {
        const model=noteModelSchema.parse(id.slice(6));
        if(model==='ollama:llama4:scout')throw new Error('Install this 67 GB model manually after checking available disk and memory: ollama pull llama4:scout');
        await notes.request('noteModelPrepare',{model});
      }else await backend.request('modelDownload',{id,token:id.startsWith('diarization:')?token():undefined});
      return inventory();
    })();
    downloads.set(id,action);try{return await action;}finally{downloads.delete(id);}
  });
}
