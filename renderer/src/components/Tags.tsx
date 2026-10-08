import {useState} from 'react';
import {tagsSchema} from '../../../shared/tags';

export function TagChips({tags=[]}:{tags?:string[]}){
 return tags.length?<span className="tag-chips">{tags.map(tag=><span key={tag}>#{tag}</span>)}</span>:null;
}

export function TagEditor({tags=[],onSave,label='Tags'}:{tags?:string[];onSave:(tags:string[])=>Promise<void>;label?:string}){
 const [draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const save=async(next:string[],clear=false)=>{
  const result=tagsSchema.safeParse(next);
  if(!result.success){setError(result.error.issues[0].message);return;}
  setBusy(true);setError('');try{await onSave(result.data);if(clear)setDraft('');}catch(error){setError((error as Error).message);}finally{setBusy(false);}
 };
 return <div className="tag-editor"><span className="muted">{label}</span><div className="tag-chips">{tags.map(tag=><span key={tag}>#{tag}<button aria-label={`Remove tag ${tag}`} disabled={busy} onClick={()=>void save(tags.filter(value=>value!==tag))}>&times;</button></span>)}</div><form onSubmit={event=>{event.preventDefault();void save([...tags,...draft.split(/[\s,]+/).filter(Boolean).map(tag=>tag.replace(/^#/,''))],true);}}><input aria-label={`Add ${label.toLowerCase()}`} placeholder="Add tags, e.g. work, interviews" value={draft} disabled={busy} onChange={event=>setDraft(event.target.value)} maxLength={500}/><button disabled={busy||!draft.trim()}>Add tags</button></form>{error&&<small role="alert" className="warning-text">{error}</small>}</div>;
}
