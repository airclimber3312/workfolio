import {useEffect,useState} from 'react';
import type {Job} from '../../../../shared/schema';
import type {DesktopState} from '../../hooks/useDesktop';
export function JobNameEditor({job,state}:{job:Job;state:DesktopState}){
 const [name,setName]=useState(job.title||job.media.name),[busy,setBusy]=useState(false);
 useEffect(()=>setName(job.title||job.media.name),[job.id,job.title,job.media.name]);
 return <div className="recording-name"><input aria-label="Transcript name" maxLength={160} value={name} onChange={event=>setName(event.target.value)}/><button disabled={busy||!name.trim()||name.trim()===(job.title||job.media.name)} onClick={()=>{setBusy(true);void state.run(()=>window.desktop.renameJob(job.id,name)).finally(()=>setBusy(false));}}>Rename</button><small>Changes this history entry’s name. Original media and exported files keep their filenames.</small></div>;
}
