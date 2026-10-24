import {useEffect,useState} from 'react';
import type {Job} from '../../../../shared/schema';
import type {DesktopState} from '../../hooks/useDesktop';
export function JobNameEditor({job,state}:{job:Job;state:DesktopState}){
 const [name,setName]=useState(job.title||job.media.name),[busy,setBusy]=useState(false);
 useEffect(()=>setName(job.title||job.media.name),[job.id,job.title,job.media.name]);
 const commit=async()=>{if(busy)return;if(!name.trim()){setName(job.title||job.media.name);return;}if(name.trim()===(job.title||job.media.name))return;setBusy(true);try{await state.run(async()=>{try{await window.desktop.renameJob(job.id,name);}catch(error){setName(job.title||job.media.name);throw error;}});}finally{setBusy(false);}};
 return <div className="recording-name"><input aria-label="Transcript name" maxLength={160} disabled={busy} value={name} onChange={event=>setName(event.target.value)} onBlur={()=>void commit()} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();if(event.key==='Escape')setName(job.title||job.media.name);}}/><small>Saved when you leave this field. A failed file rename keeps the original name and path.</small></div>;
}
