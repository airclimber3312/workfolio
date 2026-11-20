import {SpeakerCountInput} from './SpeakerCountInput';
import {useModelAvailability} from '../models/ModelAvailability';
import { useState } from 'react';
import { ArrowDown, ArrowUp, FileAudio, FileVideo, Download, FolderOpen, Plus, Upload, X, Play } from 'lucide-react';
import { settingsSchema, type MediaFile } from '../../../../shared/schema';
import {audioRecordingFormats, type AudioRecordingFormat} from '../../../../shared/recordingFormats';
import type { DesktopState } from '../../hooks/useDesktop';
import { Card, bytes, duration } from '../../components/Controls';
import { DiarizationConfig, OutputConfig, TranscriptionConfig } from './Configuration';

export function Transcribe({state, openJobs}: {state: DesktopState; openJobs: () => void}) {
  const {available}=useModelAvailability();
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);
  const {settings, run} = state;
  const [speakerOverrides,setSpeakerOverrides]=useState<Record<string,number|null>>({});
  const [audioFormat,setAudioFormat]=useState<AudioRecordingFormat>('mp3');
  const [converting,setConverting]=useState('');
  const hasVideo=files.some(file=>file.mediaType==='video');
  const extract=async (file:MediaFile)=>{
    setConverting(file.path);
    try {
      await run(async()=>{
        const audio=await window.desktop.extractAudio(file.path,audioFormat);
        if(!audio)return;
        setFiles(previous=>[...previous.filter(item=>item.path!==audio.path),audio]);
        state.setNotice('Extracted audio added to your files.');
      });
    } finally {setConverting('');}
  };
  const add = async (action: () => Promise<MediaFile[]>) => { setAdding(true); await run(async () => { const result = await action(); setFiles(previous => [...previous, ...result.filter(file => !previous.some(old => old.path === file.path))]); }); setAdding(false); };
  const move = (index: number, delta: number) => setFiles(previous => { const next = [...previous]; [next[index], next[index+delta]] = [next[index+delta], next[index]]; return next; });
  const props = {settings, onChange: state.setSettings, system: state.system};
  const validation = settingsSchema.safeParse(settings);
  const blockedReason = !state.loaded ? 'Loading settings...' : adding ? 'Inspecting selected files...' : !files.length ? 'Select audio or video to transcribe.' : settings.exportAfterTranscription&&!settings.outputDirectory.trim() ? 'Choose an output folder above.' : !available('transcription',settings.model) ? 'Download the selected transcription model in Models first.' : (settings.diarize||files.some(file=>Object.hasOwn(speakerOverrides,file.path)))&&!available('diarization',settings.diarizationModel) ? 'Download the speaker detection model in Models.' : files.some(file=>{const count=speakerOverrides[file.path];return count!=null&&(!Number.isInteger(count)||count<1||count>100);}) ? 'Enter a whole-number speaker count from 1 to 100.' : !validation.success ? 'Update transcription settings: ' + validation.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') : '';
  const start = async () => {
    if (blockedReason || starting || !validation.success) return;
    setStarting(true);
    try { await run(async () => { await window.desktop.enqueue(files.map(f => f.path), validation.data,speakerOverrides); setFiles([]); setSpeakerOverrides({}); openJobs(); }); }
    finally { setStarting(false); }
  };
  const active = state.jobs.find(j => ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(j.state));
  return <>
    <Card title="Your files" description="Add audio or video to transcribe. You can also save the audio track from any added video." actions={<button disabled={!files.length} onClick={() => {setFiles([]);setSpeakerOverrides({});}}>Clear all</button>}>
      <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={e => {e.preventDefault(); setDragging(true);}} onDragLeave={() => setDragging(false)} onDrop={e => {e.preventDefault(); setDragging(false); const paths = [...e.dataTransfer.files].map(file => window.desktop?.droppedPath(file)).filter(Boolean); if (paths.length) void add(() => window.desktop.addFiles(paths));}}>
        <div className="drop-icon"><Upload size={24}/></div><h3>Drop audio or video here</h3><p>Any media format that FFmpeg can decode</p><button className="primary" disabled={adding || !state.loaded} onClick={() => void add(() => window.desktop.selectFiles())}><Plus size={16}/>{adding ? 'Inspecting files…' : 'Select Files'}</button>
      </div>
      {!!files.length&&<div className="file-list">
        {hasVideo&&<div className="media-format"><label>Audio export format<select value={audioFormat} disabled={!!converting} onChange={event=>setAudioFormat(event.target.value as typeof audioFormat)}>
          {audioRecordingFormats.map(format=><option key={format} value={format}>{format.toUpperCase()}</option>)}
        </select></label></div>}
        {files.map((file,index)=>{
          const overridden=Object.hasOwn(speakerOverrides,file.path), count=speakerOverrides[file.path];
          const MediaIcon=file.mediaType==='video'?FileVideo:FileAudio;
          return <div className="transcribe-file" key={file.path}>
            <div className="file-row">
              <MediaIcon size={22} className="accent"/>
              <div className="file-details">
                <b>{file.name}</b>
                <small title={file.path}>{file.path}</small>
                <span>{duration(file.duration)} / {bytes(file.size)} / {file.mediaType} / {file.audioCodec}{file.videoCodec&&` / ${file.videoCodec}`}{file.resolution&&` / ${file.resolution}`}</span>
              </div>
              {file.mediaType==='video'&&<button disabled={!!converting} onClick={()=>void extract(file)}><Download size={15}/>{converting===file.path?'Extracting audio...':'Extract audio'}</button>}
              <div className="media-order">
                <button className="icon-button" title="Move up" aria-label={'Move '+file.name+' up'} disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp size={16}/></button>
                <button className="icon-button" title="Move down" aria-label={'Move '+file.name+' down'} disabled={index===files.length-1} onClick={()=>move(index,1)}><ArrowDown size={16}/></button>
                <button className="icon-button" title="Remove file" aria-label={'Remove '+file.name} onClick={()=>{
                  setFiles(previous=>previous.filter(item=>item.path!==file.path));
                  setSpeakerOverrides(({[file.path]:_removed,...remaining})=>remaining);
                }}><X size={16}/></button>
              </div>
            </div>
            <div className="file-speaker-controls">
              <span>Speaker count</span>
              <SpeakerCountInput label={'Speaker count for '+file.name} placeholder={overridden?'Auto':settings.exactSpeakers?.toString()||'Default'}
                value={count==null?'':String(count)} defaultCount={overridden?0:settings.exactSpeakers??0}
                onChange={value=>setSpeakerOverrides(previous=>({...previous,[file.path]:value===''?null:Number(value)}))}/>
              <button aria-pressed={overridden&&count===null} onClick={()=>setSpeakerOverrides(previous=>({...previous,[file.path]:null}))}>Auto detect</button>
              <button disabled={!overridden} onClick={()=>setSpeakerOverrides(({[file.path]:_removed,...remaining})=>remaining)}>Use defaults</button>
            </div>
          </div>;
        })}
      </div>}
      {settings.exportAfterTranscription&&<div className="folder-row"><FolderOpen size={18}/><div><small>OUTPUT FOLDER</small><span title={settings.outputDirectory}>{settings.outputDirectory || 'Choose where to save transcripts'}</span></div><button onClick={() => void run(async () => {const directory = await window.desktop.selectDirectory(); if(directory) state.setSettings(previous => ({...previous,outputDirectory:directory}));})}>Choose folder</button></div>}
    </Card>
    <div className="start-bar"><div><b>{files.length} {files.length === 1 ? 'file' : 'files'} ready</b><small>{duration(files.reduce((total,file) => total+file.duration,0))} total · {settings.exportAfterTranscription?(settings.outputFormats.map(f => f.toUpperCase()).join(', ') || 'Choose output formats'):'In-app transcript only'}</small></div><button className="primary big" disabled={!!blockedReason || starting} aria-describedby={blockedReason ? 'transcribe-blocked-reason' : undefined} onClick={() => void start()}><Play size={18}/>{starting ? 'Starting...' : 'Transcribe'}</button></div>
    {blockedReason && <p id="transcribe-blocked-reason" className="transcribe-blocked-reason" role="status">{blockedReason}</p>}
    <details className="transcribe-settings"><summary><b>Transcription settings</b><span>{settings.model} / {settings.device} / {settings.language || 'Auto language'} / {settings.diarize?'Speaker detection on':'Speaker detection off'}</span></summary><div className="transcribe-settings-body"><TranscriptionConfig {...props}/><DiarizationConfig {...props} tokenConfigured={state.tokenConfigured}/><OutputConfig {...props}/></div></details>
    {active && <div className="active-progress"><span>{active.media.name} · {active.message}</span><progress max={1} value={active.progress}/><button onClick={openJobs}>View jobs</button></div>}
  </>;
}
