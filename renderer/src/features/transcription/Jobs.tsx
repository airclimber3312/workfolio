import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import {ExportTranscript} from './ExportTranscript';
import { SearchInput } from "../../components/SearchInput";
import { usePageSize } from "../../hooks/usePageSize";
import {JobNameEditor} from './JobNameEditor';
import {AnimatedCollapse} from '../../components/AnimatedCollapse';
import {DateFilter} from '../../components/DateFilter';
import {matchesDate} from '../../../../shared/dateFilter';
import {isCompletedTranscript} from './transcriptAvailability';
import {DeleteTranscript} from './DeleteTranscript';
import {TagEditor,TagChips} from '../../components/Tags';
import { useEffect, useMemo, useState } from 'react';
import { FolderOpen, RotateCcw, X, FileText, Download, Trash2, Search, ChevronDown, Sparkles } from 'lucide-react';
import type { Job } from '../../../../shared/schema';
import type { DesktopState } from '../../hooks/useDesktop';
import { jobHistory, isProcessing, type HistoryFilter, type HistorySort } from './jobHistory';
import { Card, duration } from '../../components/Controls';

export function exportSettings(job: Job, state: DesktopState) {
  const current = state.settings;
  return {...job.settings, exportAfterTranscription:true, outputDirectory: current.outputDirectory || job.settings.outputDirectory, outputFormats: current.outputFormats, namingTemplate: current.namingTemplate, overwrite: current.overwrite, txt: current.txt, subtitles: current.subtitles, json: current.json, columns: current.columns};
}
export function Jobs({state, openTranscript, visible=true}: {state: DesktopState; openTranscript: (id: string, assistant?: boolean) => void; visible?:boolean}) {
 const [date,setDate]=useState('');
  const [now,setNow]=useState(Date.now()),[query,setQuery]=useState(''),[filter,setFilter]=useState<HistoryFilter>('all'),[sort,setSort]=useState<HistorySort>('recent'),[page,setPage]=useState(1),[size,setSize]=usePageSize('jobs'),[expanded,setExpanded]=useState('');
  const [deleting,setDeleting]=useState<Job>(),[clearing,setClearing]=useState<Job[]>(),[checked,setChecked]=useState<string[]>([]),[bulk,setBulk]=useState<Job[]>();
  const [diarization,setDiarization]=useState<Job>(),[count,setCount]=useState(''),[exporting,setExporting]=useState<Job[]>();
  const search=useDebouncedValue(query);
  const jobs=state.jobs;
  const exportable=jobs.filter(job=>checked.includes(job.id)&&isCompletedTranscript(job)&&!isProcessing(job)&&job.state!=='Queued');
  const completed=jobs.filter(j=>j.state==='Completed').length;
  const processing=jobs.filter(j=>isProcessing(j)).length;
  useEffect(()=>{if(!visible||!processing)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[visible,processing]);
  const history=useMemo(()=>jobHistory(jobs.filter(job=>matchesDate(job.createdAt,date)),{query:search,filter,sort,page,size}),[jobs,search,filter,sort,page,size,date]);
  useEffect(()=>{if(page!==history.page)setPage(history.page);},[history.page,page]);
  const changeFilter=(value:HistoryFilter)=>{setFilter(value);setPage(1);};
  return <><Card title={<span className="section-title">Queue & history<DateFilter label="transcription history" value={date} onChange={value=>{setDate(value);setPage(1);}}/></span>} description={`Up to ${state.settings.concurrency} heavy job${state.settings.concurrency===1?'':'s'} at a time. Successful stages stay cached.`} actions={<button onClick={()=>setClearing(jobs.filter(job=>job.state==='Completed'))} disabled={!completed}>Clear history</button>}>
    <div className="button-row"><button disabled={!history.items.some(job=>!isProcessing(job)&&job.state!=='Queued')} onClick={()=>{const ids=history.items.filter(job=>!isProcessing(job)&&job.state!=='Queued').map(job=>job.id);setChecked(previous=>ids.every(id=>previous.includes(id))?previous.filter(id=>!ids.includes(id)):[...new Set([...previous,...ids])]);}}>Select shown</button><button disabled={!jobs.some(job=>checked.includes(job.id)&&!isProcessing(job)&&job.state!=='Queued')} onClick={()=>setBulk(jobs.filter(job=>checked.includes(job.id)&&!isProcessing(job)&&job.state!=='Queued'))}><Trash2 size={14}/>Delete selected ({jobs.filter(job=>checked.includes(job.id)&&!isProcessing(job)&&job.state!=='Queued').length})</button><button disabled={!exportable.length} onClick={()=>setExporting(exportable)}><Download size={14}/>Export selected ({exportable.length})</button></div><div className="queue-counts"><span>{jobs.filter(j=>j.state==='Queued').length} queued</span><span>{processing} processing</span><span>{completed} completed</span><span>{jobs.filter(j=>j.state==='Failed').length} failed</span></div>
    <div className="history-toolbar"><label className="search-box"><Search size={16}/><SearchInput aria-label="Search transcription history" placeholder="Search names, status or #tags..." value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label><select aria-label="Filter transcription history" value={filter} onChange={e=>changeFilter(e.target.value as HistoryFilter)}><option value="all">All jobs</option><option value="active">Queued & processing</option><option value="Completed">Completed</option><option value="Failed">Failed</option><option value="Cancelled">Cancelled</option></select><select aria-label="Sort transcription history" value={sort} onChange={e=>{setSort(e.target.value as HistorySort);setPage(1);}}><option value="recent">Newest first</option><option value="oldest">Oldest first</option><option value="name">File name</option></select></div>
    {!history.total&&<div className="empty-state"><FileText size={30}/><h3>{jobs.length?'No matching jobs':'Your queue is empty'}</h3><p>{jobs.length?'Try a different search or filter.':'Add audio or video in New transcription.'}</p>{jobs.length>0&&<button onClick={()=>{setQuery('');setDate('');changeFilter('all');}}>Reset search & filter</button>}</div>}
      <div className="jobs-list">{history.items.map(job => {
        const active = isProcessing(job);
        const open=expanded===job.id;
        const elapsed = job.startedAt ? ((job.endedAt || now)-job.startedAt)/1000 : 0;
        return <article key={job.id} className="job-card compact-job"><div className="job-summary"><input type="checkbox" aria-label={'Select job '+(job.title||job.media.name)} checked={checked.includes(job.id)} disabled={active||job.state==='Queued'} onChange={event=>setChecked(previous=>event.target.checked?[...previous,job.id]:previous.filter(id=>id!==job.id))}/><button className="job-expand" aria-label={`${open?'Collapse':'Expand'} job ${(job.title||job.media.name)}`} aria-expanded={open} aria-controls={`job-${job.id}`} onClick={()=>setExpanded(previous=>previous===job.id?'':job.id)}><ChevronDown size={16}/><span><b title={job.media.path}>{(job.title||job.media.name)}</b><small>{new Date(job.createdAt).toLocaleString('en-US')} &middot; {duration(job.media.duration)} &middot; {job.settings.model}</small><TagChips tags={job.tags}/></span></button><span className={`badge state-${job.state.toLowerCase()}`}>{job.state}</span>{isCompletedTranscript(job)&&<button className="job-review" aria-label={`Review transcript ${(job.title||job.media.name)}`} onClick={()=>openTranscript(job.id)}><FileText size={14}/>Review transcript</button>}</div>
          {active&&<div className="progress-row"><progress aria-label={`Progress ${(job.title||job.media.name)}`} value={job.progress} max={1}/><span>{Math.round(job.progress*100)}%</span></div>}
          {(active||job.state==='Failed')&&<div className="job-message"><span className={job.error?'warning-text':''}>{job.message||job.error}</span></div>}
          <AnimatedCollapse id={`job-${job.id}`} open={open}><div className="job-details"><JobNameEditor job={job} state={state}/><TagEditor label="Transcript tags" knownTags={state.jobs.flatMap(j=>j.tags||[])} tags={job.tags} onSave={tags=>window.desktop.setJobTags(job.id,tags)}/><div className="job-message"><span>{job.message}</span><small>Elapsed {duration(elapsed)} &middot; {job.settings.device} &middot; {job.settings.diarize?'Speaker detection on':'No speaker detection'}</small></div><small className="path-text">{job.settings.outputDirectory}</small>
          <div className="button-row">
            {isCompletedTranscript(job)&&<button onClick={()=>openTranscript(job.id,true)}><Sparkles size={14}/>Take AI notes</button>}
            {(active || job.state === 'Queued') && <button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'cancel'))}><X size={14}/>Cancel</button>}
            {!active && job.state !== 'Queued' && <button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'retry'))}><RotateCcw size={14}/>Retry job</button>}
            {job.cacheKey && !active && job.state !== 'Queued' && <><button onClick={() => {setDiarization(job);setCount(String(job.settings.exactSpeakers??''));}}><RotateCcw size={14}/>Retry diarization</button><button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'export',exportSettings(job,state)))}><Download size={14}/>{job.state === 'Failed' && job.stage === 'exporting' ? 'Retry export' : 'Export selected formats'}</button></>}
            <button title="Open output folder" onClick={() => void state.run(() => window.desktop.openPath(job.settings.outputDirectory,'folder'))}><FolderOpen size={14}/>Output folder</button>
            {!active && job.state!=='Queued' && <button className="icon-button" title="Remove job" onClick={() => setDeleting(job)}><Trash2 size={14}/></button>}
          </div>
          {!!job.outputs.length && <details><summary>{job.outputs.length} generated files</summary>{job.outputs.map(file => <div className="generated-file" key={file}><span title={file}>{file}</span><button onClick={() => void state.run(() => window.desktop.openPath(file,'file'))}>Open File</button><button onClick={() => void state.run(() => window.desktop.openPath(file,'folder'))}>Open Folder</button><button onClick={() => void state.run(() => window.desktop.openPath(file,'copy'))}>Copy Path</button></div>)}</details>}
          </div></AnimatedCollapse>
        </article>;
      })}</div>
    <div className="history-pagination"><small role="status">{history.total?`${(history.page-1)*size+1}-${Math.min(history.page*size,history.total)} of ${history.total} jobs`:'0 jobs'}{query||filter!=='all'?` (of ${jobs.length} total)`:''}</small><label>Rows<select aria-label="Jobs per page" value={size} onChange={e=>{setSize(Number(e.target.value));setPage(1);}}>{[20,50,100].map(value=><option key={value} value={value}>{value}</option>)}</select></label><button aria-label="Previous history page" disabled={history.page<=1} onClick={()=>setPage(history.page-1)}>Previous</button><span>Page {history.page} of {history.pages}</span><button aria-label="Next history page" disabled={history.page>=history.pages} onClick={()=>setPage(history.page+1)}>Next</button></div>
    </Card>{exporting&&<ExportTranscript jobs={exporting} state={state} onClose={()=>setExporting(undefined)}/>}
    {diarization&&<div className="modal-backdrop"><div className="modal diarization-modal" role="dialog" aria-modal="true" aria-label="Retry diarization"><h2>Retry diarization</h2><p>{diarization.title||diarization.media.name}</p><label>Exact speaker count<input autoFocus aria-label="Exact speaker count for this job" type="number" min={1} max={100} step={1} placeholder="Auto" value={count} onChange={event=>setCount(event.target.value)}/></label><div className="button-row"><button onClick={()=>setDiarization(undefined)}>Cancel</button><button className="primary" disabled={!!count&&(!/^\d+$/.test(count)||Number(count)<1||Number(count)>100)} onClick={()=>void state.run(async()=>{
      await window.desktop.jobAction(diarization.id,'retryDiarization',{...diarization.settings,diarize:true,diarizationModel:state.settings.diarizationModel,minSpeakers:null,maxSpeakers:null,exactSpeakers:count?Number(count):null});
      setDiarization(undefined);
    })}>Retry diarization</button></div></div></div>}{bulk&&<DeleteTranscript jobs={bulk} state={state} onClose={()=>{setBulk(undefined);setChecked([]);}}/>}{clearing&&<DeleteTranscript scope="completed" jobs={clearing} state={state} onClose={()=>setClearing(undefined)}/>}{deleting&&<DeleteTranscript job={deleting} state={state} onClose={()=>setDeleting(undefined)}/>}</>;
}
