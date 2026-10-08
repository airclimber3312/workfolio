import {useEffect,useMemo,useState} from 'react';
import {matchesTaggedSearch} from '../../../../shared/tags';
import {TagChips} from '../../components/Tags';
import {Search,FileText} from 'lucide-react';
import type {Job} from '../../../../shared/schema';
export function TranscriptJobs({jobs,selectedId,onSelect}:{jobs:Job[];selectedId:string;onSelect:(id:string)=>void}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const all=useMemo(()=>jobs.filter(job=>job.cacheKey).slice().sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id)),[jobs]);
 const shown=useMemo(()=>all.filter(job=>matchesTaggedSearch(query,[job.media.name,job.state],job.tags)),[all,query]);
 const pages=Math.max(1,Math.ceil(shown.length/50)),current=Math.min(page,pages),items=shown.slice((current-1)*50,current*50);
 useEffect(()=>{setQuery('');const index=all.findIndex(job=>job.id===selectedId);setPage(index<0?1:Math.floor(index/50)+1);},[selectedId]);
 return <aside className="card transcript-job-panel"><h2>Transcripts</h2><label className="search-box"><Search size={15}/><input aria-label="Search transcript jobs" placeholder="Search names or #tags..." value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><small>{shown.length} transcripts</small>
 <div className="transcript-job-list" role="listbox" aria-label="Select transcript" onKeyDown={event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;event.preventDefault();const options=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]'));const index=options.indexOf(document.activeElement as HTMLButtonElement);const target=event.key==='Home'?0:event.key==='End'?options.length-1:Math.max(0,Math.min(options.length-1,index+(event.key==='ArrowDown'?1:-1)));options[target]?.focus();}}>
 {items.map((job,index)=><button data-job-id={job.id} tabIndex={selectedId===job.id||(!items.some(item=>item.id===selectedId)&&index===0)?0:-1} role="option" aria-selected={selectedId===job.id} key={job.id} onClick={()=>onSelect(job.id)}><FileText size={15}/><span><b>{job.media.name}</b><small>{new Date(job.createdAt).toLocaleDateString()} &middot; {job.state}</small><TagChips tags={job.tags}/></span></button>)}
 {!items.length&&<p className="muted">{all.length?'No matching transcripts.':'Transcribe a recording or imported file to see it here.'}</p>}
 </div>{pages>1&&<div className="transcript-job-pagination"><button aria-label="Previous transcript jobs" disabled={current<=1} onClick={()=>setPage(current-1)}>Previous</button><small>{current} / {pages}</small><button aria-label="Next transcript jobs" disabled={current>=pages} onClick={()=>setPage(current+1)}>Next</button></div>}
 </aside>;
}
