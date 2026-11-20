import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import { SearchInput } from "../../components/SearchInput";
import {DateFilter} from '../../components/DateFilter';
import {matchesDate} from '../../../../shared/dateFilter';
import {isCompletedTranscript} from './transcriptAvailability';
import {ExportTranscript} from './ExportTranscript';
import {DeleteTranscript} from './DeleteTranscript';
import type {DesktopState} from '../../hooks/useDesktop';
import {useEffect,useMemo,useState} from 'react';
import {matchesTaggedSearch} from '../../../../shared/tags';
import {TagChips} from '../../components/Tags';
import {Search,FileText,Download,Trash2} from 'lucide-react';
import type {Job} from '../../../../shared/schema';
export function TranscriptJobs({jobs,selectedId,onSelect,state,onDeleted,beforeExport}:{state:DesktopState;onDeleted:()=>void;beforeExport:(ids:string[])=>Promise<void>;jobs:Job[];selectedId:string;onSelect:(id:string)=>void}){
 const [date,setDate]=useState('');
 const [query,setQuery]=useState(''),[page,setPage]=useState(1),[checked,setChecked]=useState<string[]>([]),[bulk,setBulk]=useState<Job[]>(),[exporting,setExporting]=useState<Job[]>();
 const all=useMemo(()=>jobs.filter(isCompletedTranscript).slice().sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id)),[jobs]);
  const search=useDebouncedValue(query);
 const shown=useMemo(()=>all.filter(job=>matchesDate(job.createdAt,date)&&matchesTaggedSearch(search,[(job.title||job.media.name),job.state],job.tags)),[all,search,date]);
 const pages=Math.max(1,Math.ceil(shown.length/50)),current=Math.min(page,pages),items=shown.slice((current-1)*50,current*50);
 useEffect(()=>{const index=shown.findIndex(job=>job.id===selectedId);setPage(index<0?1:Math.floor(index/50)+1);},[selectedId]);
 const canSelect=(job:Job)=>['Completed','Failed','Cancelled'].includes(job.state);
 const removable=items.filter(canSelect);
 const selected=all.filter(job=>checked.includes(job.id)&&canSelect(job));
 return <><aside id="transcript-sidebar" className="card transcript-job-panel"><h2 className="section-title">Transcripts<DateFilter label="transcripts" value={date} onChange={value=>{setDate(value);setPage(1);}}/></h2><label className="search-box"><Search size={15}/><SearchInput aria-label="Search transcript jobs" placeholder="Search names or #tags..." value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><small>{shown.length} transcripts</small><div className="transcript-bulk-actions"><button disabled={!removable.length} onClick={()=>{const ids=removable.map(job=>job.id);setChecked(previous=>ids.every(id=>previous.includes(id))?previous.filter(id=>!ids.includes(id)):[...new Set([...previous,...ids])]);}}>{removable.length&&removable.every(job=>checked.includes(job.id))?'Deselect shown':'Select shown'}</button><button className="primary" aria-label={'Export selected ('+selected.length+')'} disabled={!selected.length} onClick={()=>setExporting(selected)}><Download size={14}/>Export{selected.length?' ('+selected.length+')':''}</button><button className="transcript-delete-selection" aria-label={'Delete selected ('+selected.length+')'} title="Delete selected transcripts" disabled={!selected.length} onClick={()=>setBulk(selected)}><Trash2 size={15}/></button></div>
 <div className="transcript-job-list" role="listbox" aria-label="Select transcript" onKeyDown={event=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;event.preventDefault();const options=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]'));const index=options.indexOf(document.activeElement as HTMLButtonElement);const target=event.key==='Home'?0:event.key==='End'?options.length-1:Math.max(0,Math.min(options.length-1,index+(event.key==='ArrowDown'?1:-1)));options[target]?.focus();}}>
 {items.map((job,index)=><div key={job.id} className="transcript-job-row"><input type="checkbox" aria-label={'Select transcript '+(job.title||job.media.name)} checked={checked.includes(job.id)} disabled={!removable.some(item=>item.id===job.id)} onChange={event=>setChecked(previous=>event.target.checked?[...previous,job.id]:previous.filter(id=>id!==job.id))}/><button data-job-id={job.id} tabIndex={selectedId===job.id||(!items.some(item=>item.id===selectedId)&&index===0)?0:-1} role="option" aria-selected={selectedId===job.id} key={job.id} onClick={()=>onSelect(job.id)}><FileText size={15}/><span><b>{(job.title||job.media.name)}</b><small>{new Date(job.createdAt).toLocaleDateString('en-US')} &middot; {job.state}</small><TagChips tags={job.tags}/></span></button></div>)}
 {!items.length&&<p className="muted">{all.length?'No matching transcripts.':'Transcribe a recording or imported file to see it here.'}</p>}
 </div>{pages>1&&<div className="transcript-job-pagination"><button aria-label="Previous transcript jobs" disabled={current<=1} onClick={()=>setPage(current-1)}>Previous</button><small>{current} / {pages}</small><button aria-label="Next transcript jobs" disabled={current>=pages} onClick={()=>setPage(current+1)}>Next</button></div>}
 </aside>{exporting&&<ExportTranscript jobs={exporting} state={state} beforeExport={()=>beforeExport(exporting.map(job=>job.id))} onClose={()=>setExporting(undefined)}/>} {bulk&&<DeleteTranscript jobs={bulk} state={state} onDeleted={()=>{if(bulk.some(job=>job.id===selectedId))onDeleted();}} onClose={()=>{setBulk(undefined);setChecked([]);}}/>}</>;
}
