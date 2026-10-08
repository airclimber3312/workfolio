import {useEffect,useState} from 'react';
import {noteModels} from '../../../../shared/noteModels';
export function NoteModelPicker({value,onChange,disabled=false}:{value:string;onChange:(value:string)=>void;disabled?:boolean}){
 const [status,setStatus]=useState(''),[preparing,setPreparing]=useState(false);
 useEffect(()=>{setStatus('');},[value]);
 const local=value.startsWith('ollama:'),name=value.slice(7);
 const check=async(download=false)=>{setPreparing(true);try{const result=await (download?window.desktop.prepareNoteModel(value):window.desktop.noteModelStatus(value));setStatus(result.message);}catch(error){setStatus((error as Error).message);}finally{setPreparing(false);}};
 return <div><label>Local model<select aria-label="AI notes model" disabled={disabled||preparing} value={value} onChange={e=>onChange(e.target.value)}>{noteModels.map(model=><option key={model.id} value={model.id}>{model.label}</option>)}</select></label>{local&&<div className="model-setup"><small>Requires Ollama running on this computer. Download once, then generate locally. <code>ollama pull {name}</code>{name==='llama4:scout'&&' — about 67 GB; unsuitable for an 8 GB GPU without substantial CPU/RAM offload.'}</small><div className="button-row"><button disabled={disabled||preparing} onClick={()=>void check()}>Test local model</button>{name!=='llama4:scout'&&<button disabled={disabled||preparing} onClick={()=>void check(true)}>{preparing?'Checking / downloading…':'Download model'}</button>}</div>{status&&<small role="status">{status}</small>}</div>}</div>;
}
