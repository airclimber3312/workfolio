import {useDebouncedValue} from '../../hooks/useDebouncedValue';
import { SearchInput } from "../../components/SearchInput";
import { matchesSearch } from "../../../../shared/search";
import {JobNameEditor} from './JobNameEditor';
import {isCompletedTranscript} from './transcriptAvailability';
import {DeleteTranscript} from './DeleteTranscript';
import {ExportTranscript} from './ExportTranscript';
import {TagEditor} from '../../components/Tags';
import {TranscriptJobs} from './TranscriptJobs';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Copy, Download, Save, Search, Users, FileText, Trash2, FileAudio } from 'lucide-react';
import type { Transcript as TranscriptData } from '../../../../shared/schema';
import {audioRecordingFormats, type AudioRecordingFormat} from '../../../../shared/recordingFormats';
import type { DesktopState } from '../../hooks/useDesktop';
import { bytes, Card, duration, Toggle } from '../../components/Controls';
import { transcriptParagraphs } from './transcriptFlow';
import {TranscriptAssistant} from './TranscriptAssistant';

const sidebarKey='workfolio.transcriptSidebarWidth';
const minSidebar=230,maxSidebar=520;
const clampSidebar=(width:number)=>Math.max(minSidebar,Math.min(maxSidebar,width));
const mediaSize=(size:number)=>size>=1024**2?bytes(size):size>=1024?`${(size/1024).toFixed(1)} KB`:`${size} B`;
const colors = ['#9ad0b3','#a7b9f3','#e5b188','#d5a7de','#e8ce83','#88cfdb'];
export function Transcript({state, selectedId, onSelect, onDirty, reviewRevision=0,assistantOpen=false,visible=true}: {visible?:boolean;state: DesktopState; selectedId: string; onSelect: (id: string) => void; onDirty: (value: boolean) => void;reviewRevision?:number;assistantOpen?:boolean}) {
  const [deleting,setDeleting]=useState(false),[exporting,setExporting]=useState(false);
  const [sidebarWidth,setSidebarWidth]=useState(()=>{
    try {const saved=Number(localStorage.getItem(sidebarKey));return saved?clampSidebar(saved):280;}
    catch {return 280;}
  });
  const drag=useRef<{x:number;width:number}|undefined>(undefined);
  useEffect(()=>{try{localStorage.setItem(sidebarKey,String(sidebarWidth));}catch{/* Storage may be disabled. */}},[sidebarWidth]);
  const [data,setData] = useState<TranscriptData>();
  const [dirty,setDirty] = useState(false);
  const [query,setQuery] = useState('');
  const search=useDebouncedValue(query);
  const [speakerFilter,setSpeakerFilter] = useState('');
  const [timestamps,setTimestamps] = useState(true);
  const [showSpeakers,setShowSpeakers] = useState(true);
  const [manager,setManager] = useState(false);
  const [time,setTime] = useState(0);
  const [missingMedia,setMissingMedia]=useState('');
  const [missingOriginal,setMissingOriginal]=useState(false);
  const [audioPath,setAudioPath]=useState('');
  const [audioFormat,setAudioFormat]=useState<AudioRecordingFormat>('mp3');
  const [extracting,setExtracting]=useState(false);
  const [mediaError,setMediaError] = useState(false);
  const [loading,setLoading] = useState(false);
  const [page,setPage] = useState(0);
  const [expandedVideo,setExpandedVideo] = useState(false);
  const [fullScreen,setFullScreen]=useState(false);
  const [relinking,setRelinking]=useState(false);
  const [follow,setFollow]=useState(true);
  const [jump,setJump] = useState({hours:0,minutes:0,seconds:0});
  const player = useRef<HTMLVideoElement>(null);
  const segmentList = useRef<HTMLDivElement>(null);
  const edits = useRef(new Map<number,string>());
  const view = state.settings.transcriptView;
  useEffect(() => {
    segmentList.current?.querySelectorAll<HTMLTextAreaElement>('textarea').forEach(input => {
      input.style.height = '';
      if (view === 'conversation') {input.style.height='auto';input.style.height=input.scrollHeight+'px';}
    });
  },[view,data,page,search,speakerFilter]);
  useEffect(()=>{setDeleting(false);setExporting(false);},[selectedId]);
  const job = state.jobs.find(j => j.id === selectedId&&isCompletedTranscript(j));
  const processing=!!job&&!['Completed','Failed','Cancelled'].includes(job.state);
  useEffect(() => {onDirty(dirty);},[dirty,onDirty]);
  useEffect(() => {setPage(0);},[search,speakerFilter,selectedId]);
  useEffect(() => {const guard = (event: BeforeUnloadEvent) => {if(dirty){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return () => window.removeEventListener('beforeunload',guard);},[dirty]);
  useEffect(() => {
    let alive = true; edits.current.clear(); setData(undefined); setDirty(false); setMediaError(false);setMissingMedia('');setMissingOriginal(false);setAudioPath(''); setTime(0); setLoading(false);setManager(false);
    if (selectedId && job?.cacheKey) { setLoading(true); void state.run(async () => {const result=await window.desktop.transcript(selectedId); if(alive)setData(result);}).finally(() => {if(alive) setLoading(false);}); }
    return () => {alive=false;};
  },[selectedId, job?.cacheKey,job?.transcriptCompletedAt??job?.endedAt,reviewRevision]);
  useEffect(()=>{setExpandedVideo(false);},[selectedId]);
  useEffect(()=>{const changed=()=>setFullScreen(document.fullscreenElement===player.current);document.addEventListener('fullscreenchange',changed);return()=>document.removeEventListener('fullscreenchange',changed);},[]);
  useEffect(()=>{void window.desktop.transcriptPlayback(visible&&job?{id:job.id,time}:null).catch(()=>{});},[job?.id,time,visible]);
  useEffect(()=>()=>{void window.desktop.transcriptPlayback(null).catch(()=>{});},[]);
  const linkedAudio=job?.audioFiles??[];
  const activeAudio=linkedAudio.find(file=>file.path===audioPath)??(missingOriginal?linkedAudio.at(-1):undefined);
  const comparedAudio=activeAudio??linkedAudio.at(-1);
  const playbackMedia=activeAudio??job?.media;
  const video=playbackMedia?.mediaType!=='audio';
  useEffect(()=>{
    if(!job||!visible)return;
    let alive=true;
    setData(previous=>previous?{...previous,file:job.media.path}:previous);
    void window.desktop.mediaAvailability('job',job.id).then(value=>{
      if(alive)setMissingOriginal(!value.available);
    }).catch(()=>{});
    return ()=>{alive=false;};
  },[job?.id,job?.media.path,job?.mediaDeleted,visible]);
  useEffect(()=>{
    if(!job||!visible)return;
    let alive=true;
    setMediaError(false);
    void window.desktop.mediaAvailability(activeAudio?'job-audio':'job',job.id,activeAudio?.path).then(value=>{
      if(alive)setMissingMedia(value.message);
    }).catch(()=>{});
    return ()=>{alive=false;};
  },[job?.id,job?.media.path,job?.mediaDeleted,activeAudio?.path,visible]);
  const extractAudio=async()=>{
    if(!job||extracting)return;
    setExtracting(true);
    try{
      await state.run(async()=>{
        const audio=await window.desktop.extractTranscriptAudio(job.id,audioFormat);
        if(audio){
          setAudioPath(audio.path);
          state.setNotice('Extracted audio saved and linked to this transcript.');
        }
      });
    }finally{setExtracting(false);}
  };
  const beforeExport=async(ids:string[])=>{
    if(dirty&&ids.includes(selectedId))throw new Error('Save edits before exporting, or discard them by reopening this transcript.');
  };
  const effective = () => data ? {...data,segments:data.segments.map((s,index)=>edits.current.has(index)?{...s,text:edits.current.get(index)!,words:undefined,confidence:undefined,avg_logprob:undefined}:s)} : undefined;
  const save = async () => { const value=effective();if(value && job) {await window.desktop.saveTranscript(job.id,value);setData(value);edits.current.clear();setDirty(false); state.setNotice('Transcript edits saved. Re-export to update output files.');} };
  const speakers = Object.keys(data?.speakers || {});
  const rename = (raw: string,name: string) => {setData(previous => previous ? {...previous,speakers:{...previous.speakers,[raw]:name}} : previous);setDirty(true);};
  const seek = (value: number) => { if(player.current) {setFollow(true);player.current.currentTime=value;setTime(value);} };
  const filtered=useMemo(() => data?.segments.map((segment,index) => ({segment,index})).filter(({segment}) => matchesSearch(search, [segment.text]) && (!speakerFilter || segment.speaker === speakerFilter)) || [],[data,search,speakerFilter]);
  useEffect(()=>{
    if(!follow||!data||(segmentList.current?.contains(document.activeElement)&&document.activeElement?.matches('textarea,[contenteditable]')))return;
    const active=filtered.findIndex(({segment})=>time>=segment.start&&time<segment.end);if(active<0)return;
    const targetPage=Math.floor(active/100);if(targetPage!==page){setPage(targetPage);return;}
    const container=segmentList.current,element=container?.querySelector<HTMLElement>('[data-segment="'+filtered[active].index+'"]');
    if(container&&element){const top=element.getBoundingClientRect().top-container.getBoundingClientRect().top+container.scrollTop;container.scrollTo({top:Math.max(0,top-container.clientHeight*.35),behavior:'smooth'});}
  },[time,follow,page,filtered,view]);
  const jumpTo=() => {const seconds=jump.hours*3600+jump.minutes*60+jump.seconds;seek(seconds);const index=filtered.findIndex(({segment})=>segment.end>seconds);if(index>=0)setPage(Math.floor(index/100));};
  const copyAll = () => state.run(async () => {const value=effective();if(value)await window.desktop.copyText(transcriptParagraphs(value.segments.map((segment,index)=>({segment,index}))).map(p=>p.map(({segment:s},i)=>`${timestamps?'('+duration(s.start)+') ':''}${showSpeakers&&i===0&&s.speaker?(value.speakers[s.speaker]||s.speaker)+': ':''}${s.text}`).join(' ')).join('\n\n')); state.setNotice('Transcript copied.');});
  const switchJob = (id: string) => { if(dirty && !window.confirm('Discard unsaved transcript edits?')) return; onSelect(id); };
  return <>
    <div className="transcript-layout" style={{"--transcript-sidebar-width":sidebarWidth+"px"} as CSSProperties}><TranscriptJobs state={state} beforeExport={beforeExport} onDeleted={()=>{edits.current.clear();setDirty(false);onSelect('');}} jobs={state.jobs} selectedId={selectedId} onSelect={switchJob}/><div className="transcript-divider" role="separator" aria-label="Resize transcript sidebar" aria-controls="transcript-sidebar" aria-orientation="vertical" aria-valuemin={minSidebar} aria-valuemax={maxSidebar} aria-valuenow={sidebarWidth} tabIndex={0}
      onPointerDown={event=>{
        if(event.button!==0)return;
        const panel=document.getElementById('transcript-sidebar');
        drag.current={x:event.clientX,width:panel?.getBoundingClientRect().width??sidebarWidth};
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event=>{if(drag.current)setSidebarWidth(clampSidebar(drag.current.width+event.clientX-drag.current.x));}}
      onLostPointerCapture={()=>{drag.current=undefined;}}
      onKeyDown={event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        setSidebarWidth(width=>clampSidebar(event.key==='Home'?minSidebar:event.key==='End'?maxSidebar:width+(event.key==='ArrowLeft'?-16:16)));
      }}/><div className="transcript-editor"><Card title={job?.title||job?.media.name||'Transcript workspace'} description="Review the text, name speakers, and export your changes." actions={job&&<button disabled={!['Completed','Failed','Cancelled'].includes(job.state)} onClick={()=>setDeleting(true)}><Trash2 size={14}/>Delete transcript</button>}>
      {job&&<JobNameEditor job={job} state={state}/>}
      {job&&<TagEditor key={job.id} label="Transcript tags" knownTags={state.jobs.flatMap(j=>j.tags||[])} tags={job.tags} onSave={tags=>window.desktop.setJobTags(job.id,tags)}/>}
      {!data && <div className="empty-state"><FileText size={36}/><h3>{loading ? 'Loading transcript…' : 'Select a transcript to get started'}</h3><p>Only successfully completed transcripts are shown here. Running and failed jobs remain in Queue & history.</p></div>}
      {data && job && <>
        <div className="transcript-tools"><div className="search-box"><Search size={16}/><SearchInput aria-label="Search transcript" placeholder="Search transcript…" value={query} onChange={e => setQuery(e.target.value)}/></div><select aria-label="Transcript view" value={view} onChange={e => {const value=effective();if(value){setData(value);edits.current.clear();}state.setSettings(previous => ({...previous,transcriptView:e.target.value as typeof view}));}}><option value="flow">Flowing paragraphs</option><option value="cards">Cards</option><option value="conversation">Conversation</option></select><select aria-label="Filter speaker" value={speakerFilter} onChange={e => setSpeakerFilter(e.target.value)}><option value="">All speakers</option>{speakers.map(raw => <option key={raw} value={raw}>{data.speakers[raw]}</option>)}</select><button onClick={() => setManager(true)}><Users size={16}/>Speakers</button><button onClick={() => void copyAll()}><Copy size={16}/>Copy all</button><button onMouseDown={e => e.preventDefault()} onClick={() => void state.run(async () => { const active=document.activeElement; const selection=active instanceof HTMLTextAreaElement ? active.value.slice(active.selectionStart,active.selectionEnd) : window.getSelection()?.toString(); if(selection) {await window.desktop.copyText(selection);state.setNotice('Selected text copied.');} else state.setNotice('Select some transcript text first.'); })}>Copy selection</button><button className="primary" disabled={!dirty||processing} onClick={() => void state.run(save)}><Save size={16}/>Save edits</button></div>
        <div className="transcript-meta"><span>{data.segments.length} segments · {speakers.length} speakers · {data.language || 'Unknown language'} · {duration(data.duration)}</span><div className="jump-control">{(['hours','minutes','seconds'] as const).map((unit,index) => <label key={unit}><span>{['HH','MM','SS'][index]}</span><input type="number" aria-label={`Jump ${unit}`} min={0} max={unit==='hours' ? 99999 : 59} step={1} value={jump[unit]} onChange={e=>{const value=Math.max(0,Math.min(unit==='hours' ? 99999 : 59,Math.floor(Number(e.target.value)||0)));setJump(previous=>({...previous,[unit]:value}));}} onKeyDown={e=>{if(e.key==='Enter')jumpTo();}}/></label>)}<button onClick={jumpTo}>Jump</button></div><Toggle label="Follow playback" value={follow} onChange={setFollow}/><Toggle label="Show speakers" value={showSpeakers} onChange={setShowSpeakers}/><Toggle label="Timestamps" value={timestamps} onChange={setTimestamps}/></div>
        <div className="media-source">
          <div>
            <small>{activeAudio?'EXTRACTED AUDIO':'ORIGINAL MEDIA'}</small>
            <span className="transcript-media-path" title={playbackMedia?.path}>{playbackMedia?.path}</span>
            <span>Original {mediaSize(job.media.size)}{comparedAudio&&` · Extracted audio ${mediaSize(comparedAudio.size)}`}</span>
          </div>
          {!!linkedAudio.length&&<select className="transcript-playback-source" aria-label="Playback source" title="Playback source" value={activeAudio?.path??''} onChange={event=>setAudioPath(event.target.value)}>
            <option value="" disabled={missingOriginal||job.mediaDeleted}>Original {job.media.mediaType}</option>
            {linkedAudio.map(audio=><option key={audio.path} value={audio.path}>{audio.name}</option>)}
          </select>}
          {job.media.mediaType==='video'&&<span className="transcript-extract">
            <select aria-label="Audio format" title="Audio format" value={audioFormat} disabled={extracting} onChange={event=>setAudioFormat(event.target.value as AudioRecordingFormat)}>
              {audioRecordingFormats.map(format=><option key={format} value={format}>{format.toUpperCase()}</option>)}
            </select>
            <button disabled={extracting||relinking||processing||missingOriginal||job.mediaDeleted} onClick={()=>void extractAudio()}><FileAudio size={13}/>{extracting?'Extracting audio...':'Extract audio'}</button>
          </span>}
          <button disabled={processing||relinking||extracting} onClick={()=>{setRelinking(true);void state.run(async()=>{const media=await window.desktop.relinkTranscript(job.id);if(media){setAudioPath('');setMediaError(false);setMissingMedia('');state.setNotice('Source location updated. Transcript timings and text were retained.');}}).finally(()=>setRelinking(false));}}>{relinking?'Locating...':'Locate media'}</button>
          <button onClick={()=>void state.run(()=>window.desktop.copyText(playbackMedia?.path??job.media.path))}>Copy source path</button>
          {!missingMedia&&!mediaError&&video&&<><button onClick={()=>setExpandedVideo(value=>!value)}>{expandedVideo?'Small video':'Expand video'}</button><button onClick={()=>void state.run(async()=>{if(document.fullscreenElement)await document.exitFullscreen();else await player.current?.requestFullscreen();})}>{fullScreen?'Exit fullscreen':'Fullscreen video'}</button></>}
        </div>
        {!missingMedia&&!mediaError&&playbackMedia&&<video ref={player} className={`media-player ${expandedVideo&&video?'expanded-video':''} ${video?'':'audio-player'}`}
          src={`media://${job.id}/${activeAudio?'audio':'source'}?path=${encodeURIComponent(playbackMedia.path)}`}
          controls onSeeking={()=>setTime(player.current?.currentTime||0)} onTimeUpdate={()=>setTime(player.current?.currentTime||0)} onError={()=>setMediaError(true)}/>}
        {(missingMedia||mediaError)&&<p role="alert" className="warning-text">{missingMedia||"The video/audio file could not be played. It may be unavailable or use an unsupported format. Your saved transcript and notes are still available."}</p>}
        <div ref={segmentList} className={`transcript-segments ${view === 'flow'?'flow-transcript':view === 'conversation' ? 'conversation-view' : ''}`}>{view==='flow'?transcriptParagraphs(filtered.slice(page*100,(page+1)*100)).map((paragraph,i)=><p className="transcript-paragraph" key={i}>{paragraph.map(({segment,index},j)=><span data-segment={index} className={time>=segment.start&&time<segment.end?'playing-inline':''} key={index}>{timestamps&&<><button className="timestamp" title="Seek to segment" onClick={()=>seek(segment.start)}>({duration(segment.start)})</button>{' '}</>}{showSpeakers&&j===0&&segment.speaker&&<b className="flow-speaker">{data.speakers[segment.speaker]||segment.speaker}: </b>}<span role="textbox" aria-label={`Transcript segment ${index+1}`} contentEditable="plaintext-only" suppressContentEditableWarning ref={element=>{if(element && element!==document.activeElement)element.textContent=edits.current.get(index)??segment.text;}} onInput={e=>{edits.current.set(index,e.currentTarget.textContent||'');setDirty(true);}} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}>{segment.text}</span>{' '}</span>)}</p>):filtered.slice(page*100,(page+1)*100).map(({segment,index}) => {
          const color = colors[Math.max(0,speakers.indexOf(segment.speaker || '')) % colors.length];
          return <article data-segment={index} key={index} className={`segment ${view === 'conversation' ? 'conversation-segment' : ''} ${time >= segment.start && time < segment.end ? 'playing' : ''}`} style={{borderLeftColor:color}}><div className="segment-header"><button className="timestamp" title="Seek to segment" onClick={() => seek(segment.start)}>{timestamps ? view === 'conversation' ? `[${duration(segment.start)}]` : `${duration(segment.start)}.${String(Math.floor(segment.start%1*1000)).padStart(3,'0')} — ${duration(segment.end)}` : `Segment ${index+1}`}</button><span className="segment-speaker" hidden={!showSpeakers} style={{color}}>{segment.speaker ? (data.speakers[segment.speaker] || segment.speaker) : (view === 'cards' ? 'Unassigned' : '')}{view === 'conversation' && segment.speaker ? ':' : ''}</span></div><textarea aria-label={`Transcript segment ${index+1}`} value={segment.text} rows={Math.max(2,Math.ceil(segment.text.length/120))} onChange={e => {const text=e.target.value;setData(previous => previous ? {...previous,segments:previous.segments.map((s,i) => i === index ? {...s,text,words:undefined,confidence:undefined,avg_logprob:undefined} : s)} : previous);setDirty(true);}}/></article>;
        })}</div><div className="button-row"><span className="muted">{filtered.length} matching segments · Page {page+1} of {Math.max(1,Math.ceil(filtered.length/100))}</span><button disabled={page===0} onClick={() => {setFollow(false);setPage(p => p-1);}}>Previous</button><button disabled={(page+1)*100>=filtered.length} onClick={() => {setFollow(false);setPage(p => p+1);}}>Next</button></div><TranscriptAssistant key={job.id} openOnLoad={assistantOpen} state={state} jobId={job.id} title={(job.title||job.media.name)} sourceText={()=>{
          const transcript=effective();
          return transcript?.segments.map(segment=>`[${duration(segment.start)}] ${segment.speaker?(transcript.speakers[segment.speaker]||segment.speaker)+': ':''}${segment.text}`).join("\n")||"";
        }}/><div className="export-footer"><p>{dirty ? 'You have unsaved edits.' : 'Changes are stored locally.'} Export uses the formats selected in Transcribe or Settings.</p><button className="primary" disabled={processing} onClick={()=>setExporting(true)}><Download size={16}/>{processing?'Export in progress...':'Export files'}</button></div>
      </>}
    </Card></div></div>
    {deleting&&job&&<DeleteTranscript job={job} state={state} onClose={()=>setDeleting(false)} onDeleted={()=>{edits.current.clear();setDirty(false);onSelect('');}}/>}
    {exporting&&job&&<ExportTranscript job={job} state={state} onClose={()=>setExporting(false)} beforeExport={()=>beforeExport([job.id])}/>}
    {manager && data && <div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-label="Speaker manager"><div className="card-heading"><h2>Speaker manager</h2><button onClick={() => setManager(false)}>Done</button></div><p className="muted">Names update every matching segment. Save edits to keep changes.</p>{!speakers.length && <p>No speakers detected. Enable diarization and retry from Queue & history.</p>}{speakers.map((raw,index) => {const segments=data.segments.filter(s => s.speaker === raw);return <div className="speaker-row" key={raw}><i style={{background:colors[index%colors.length]}}/><div><b>{raw}</b><small>{segments.length} segments · {duration(segments.reduce((sum,s) => sum+s.end-s.start,0))} speaking</small></div><input aria-label={`Name for ${raw}`} value={data.speakers[raw]} onChange={e => rename(raw,e.target.value)}/></div>;})}</div></div>}
  </>;
}
