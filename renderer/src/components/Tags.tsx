import {useId,useState} from 'react';
import {tagsSchema} from '../../../shared/tags';

export function TagChips({tags=[]}:{tags?:string[]}){
 return tags.length?<span className="tag-chips">{tags.map(tag=><span key={tag}>#{tag}</span>)}</span>:null;
}

export function TagEditor({tags=[],knownTags=[],onSave,label='Tags'}:{tags?:string[];knownTags?:string[];onSave:(tags:string[])=>Promise<void>;label?:string}){
 const listId=useId();
 const [draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[focused,setFocused]=useState(false),[recordingTags,setRecordingTags]=useState<string[]>([]),[active,setActive]=useState(-1);
 const suggestions=[...new Set([...knownTags,...recordingTags])].filter(tag=>!tags.includes(tag)&&tag.includes(draft.trim().replace(/^#/,'').toLocaleLowerCase())).sort().slice(0,8);
 const save=async(next:string[],clear=false)=>{
  const result=tagsSchema.safeParse(next);
  if(!result.success){setError(result.error.issues[0].message);return;}
  setBusy(true);setError('');try{await onSave(result.data);if(clear)setDraft('');setActive(-1);}catch(error){setError((error as Error).message);}finally{setBusy(false);}
 };
 const add=()=>draft.trim()?save([...tags,...draft.split(/[\s,]+/).filter(Boolean).map(tag=>tag.replace(/^#/,''))],true):Promise.resolve();
 return <div className="tag-editor"><span className="tag-label">Tags</span><div className="tag-input-wrap"><form className="tag-input" onSubmit={event=>{event.preventDefault();void add();}} onFocus={()=>{setFocused(true);void window.desktop.recordings().then(rows=>setRecordingTags(rows.flatMap(row=>row.tags||[]))).catch(()=>{});}} onBlur={event=>{if(!event.currentTarget.parentElement?.contains(event.relatedTarget as Node))setFocused(false);}}><div className="tag-chips">{tags.map(tag=><span key={tag}>{tag}<button type="button" aria-label={`Remove tag ${tag}`} disabled={busy} onClick={()=>void save(tags.filter(value=>value!==tag))}>&times;</button></span>)}</div><input role="combobox" aria-expanded={focused&&suggestions.length>0} aria-autocomplete="list" aria-controls={listId} aria-activedescendant={focused&&active>=0&&suggestions[active]?`${listId}-${active}`:undefined} aria-label={`Add ${label.toLowerCase()}`} placeholder={tags.length?'Add tag...':'Add tags...'} value={draft} disabled={busy} onChange={event=>{setDraft(event.target.value);setFocused(true);setActive(-1);}} onKeyDown={event=>{
 if(event.key==='Escape'){setFocused(false);setActive(-1);}
 else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setFocused(true);setActive(previous=>Math.max(0,Math.min(suggestions.length-1,previous+(event.key==='ArrowDown'?1:-1))));}
 else if(event.key==='Enter'&&focused&&active>=0&&suggestions[active]){event.preventDefault();void save([...tags,suggestions[active]],true);}
 else if(event.key===','&&draft.trim()){event.preventDefault();void add();}
 }} maxLength={500}/>{draft.trim()&&<button className="tag-add" aria-label="Add tags" disabled={busy} title="Add tags (Enter)">+</button>}</form>{focused&&suggestions.length>0&&<div className="tag-suggestions" id={listId} role="listbox" aria-label="Previously used tags"><small>Previously used</small>{suggestions.map((tag,index)=><button type="button" role="option" id={`${listId}-${index}`} aria-selected={active===index} key={tag} onMouseDown={event=>event.preventDefault()} onClick={()=>void save([...tags,tag],true)}><span>{tag}</span></button>)}</div>}</div>{error&&<small role="alert" className="warning-text">{error}</small>}</div>;
}
