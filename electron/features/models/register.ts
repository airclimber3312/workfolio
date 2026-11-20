import {noteModels,noteModelSchema} from '../../../shared/noteModels';
import type {LibraryModel} from '../../../shared/modelLibrary';
import type {Backend} from '../../infrastructure/backend';
import type {LocalNoteRuntime} from '../notes/localRuntime';
import {z} from 'zod';

export function registerModelLibrary(handle:(channel:string,callback:(...args:any[])=>any)=>void,backend:Backend,notes:Backend,runtime:LocalNoteRuntime,token:()=>string,options:{beforeRemove?:()=>void;confirmRemove?:(model:LibraryModel)=>Promise<boolean>;afterRemove?:()=>void|Promise<void>;settings?:()=>import('../../../shared/schema').Settings}={}) {
  let removing=false;
  const downloads=new Map<string,Promise<unknown>>();
  const inventory=async():Promise<LibraryModel[]>=>{
    const models:LibraryModel[]=await backend.request('modelLibrary',{settings:options.settings?.()});
    let installed:string[]=[],detail='Download from Models to set up the local engine.';
    try {
      await runtime.ensure(false);
      const response=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(5000)});
      if(!response.ok)throw new Error('Local model inventory unavailable.');
      const data=await response.json() as {models?:{name:string}[]};installed=(data.models||[]).map(m=>m.name);detail='Local Ollama engine';
    }catch { /* An absent engine is normal before the first explicit download. */ }
    models.push(...noteModels.filter(m=>m.id.startsWith('ollama:')).map(m=>({id:'notes:'+m.id,name:m.id,category:'notes' as const,installed:installed.some(name=>name===m.id.slice(7)||name===m.id.slice(7)+':latest'),detail,manual:m.id==='ollama:llama4:scout'})));
    return models.filter(model=>model.category==='support'||model.category==='transcription'||model.category==='live'&&model.name==='nemotron-streaming'||model.category==='notes'&&noteModels.some(note=>note.id===model.name)||model.category==='diarization'&&model.name==='pyannote/speaker-diarization-community-1');
  };
  handle('models:library',inventory);
  handle('models:download',async value=>{
    const id=z.string().max(200).parse(value);
    if(removing)throw new Error('Wait for model deletion to finish.');
    if(downloads.has(id))return downloads.get(id);
    const action=(async()=>{
      if((await inventory()).some(model=>model.id===id&&model.installed))return inventory();
      if(id.startsWith('notes:ollama:')) {
        const model=noteModelSchema.parse(id.slice(6));
        if(model==='ollama:llama4:scout')throw new Error('Install this 67 GB model manually after checking available disk and memory: ollama pull llama4:scout');
        await notes.request('noteModelPrepare',{model});
      }else await backend.request('modelDownload',{id,settings:options.settings?.(),token:(id.startsWith('diarization:')||id.startsWith('transcription:')&&options.settings?.().diarize)?token():undefined});
      const ready=await inventory();if(!ready.some(model=>model.id===id&&model.installed))throw new Error('The model is not ready after download. Check Diagnostics and retry.');return ready;
    })();
    downloads.set(id,action);try{return await action;}finally{downloads.delete(id);}
  });
  handle('models:remove',async value=>{
    const id=z.string().max(200).parse(value);
    if(removing||downloads.size)throw new Error('Wait for model operations to finish before deleting models.');
    options.beforeRemove?.();
    const model=(await inventory()).find(model=>model.id===id);
    if(!model)throw new Error('Unknown model.');
    if(!await options.confirmRemove?.(model))return null;
    if(removing||downloads.size)throw new Error('Wait for model operations to finish before deleting models.');
    options.beforeRemove?.();
    removing=true;try{
    if(id.startsWith('notes:ollama:')){
      const name=noteModelSchema.parse(id.slice(6)).slice(7);
      await runtime.ensure(false);
      const response=await fetch('http://127.0.0.1:11434/api/delete',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:name}),signal:AbortSignal.timeout(120000)});
      if(!response.ok&&response.status!==404)throw new Error('Local model deletion failed. Check the local engine and retry.');
    }else await backend.request('modelRemove',{id});
    await options.afterRemove?.();
    const remaining=await inventory();if(remaining.some(model=>model.id===id&&model.installed))throw new Error('The model still appears installed. Check Diagnostics before retrying deletion.');return remaining;
    }finally{removing=false;}
  });

  return {isRemoving:()=>removing};
}
