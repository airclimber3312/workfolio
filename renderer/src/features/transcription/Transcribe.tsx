import {useModelAvailability} from '../models/ModelAvailability';
import { useState } from 'react';
import { ArrowDown, ArrowUp, FileAudio, FolderOpen, Plus, Upload, X, Play } from 'lucide-react';
import { settingsSchema, type MediaFile } from '../../../../shared/schema';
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
  const [speakerOverride,setSpeakerOverride]=useState<number|null|undefined>(undefined);
  const [speakerDetection,setSpeakerDetection]=useState<boolean|null>(null);
  const jobSettings={...settings,diarize:speakerDetection??settings.diarize,exactSpeakers:speakerOverride===undefined?settings.exactSpeakers:speakerOverride};
  const add = async (action: () => Promise<MediaFile[]>) => { setAdding(true); await run(async () => { const result = await action(); setFiles(previous => [...previous, ...result.filter(file => !previous.some(old => old.path === file.path))]); }); setAdding(false); };
  const move = (index: number, delta: number) => setFiles(previous => { const next = [...previous]; [next[index], next[index+delta]] = [next[index+delta], next[index]]; return next; });
  const props = {settings, onChange: state.setSettings, system: state.system};
  const validation = settingsSchema.safeParse(jobSettings);
  const blockedReason = !state.loaded ? 'Loading settings...' : adding ? 'Inspecting selected files...' : !files.length ? 'Select audio or video to transcribe.' : settings.model!=='canary-qwen-2.5b'&&!available('support','silero') ? 'Download Voice detection support in Models first.' : settings.align&&!available('support','alignment:'+(settings.language||'en')) ? 'Download Word alignment support for '+(settings.language||'en')+' in Models first.' : settings.exportAfterTranscription&&!settings.outputDirectory.trim() ? 'Choose an output folder above.' : !available('transcription',settings.model) ? 'Download the selected transcription model in Models first.' : jobSettings.diarize&&!available('diarization',settings.diarizationModel) ? 'Download the selected speaker detection model in Models first.' : !validation.success ? 'Update transcription settings: ' + validation.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') : '';
  const start = async () => {
    if (blockedReason || starting || !validation.success) return;
    setStarting(true);
    try { await run(async () => { await window.desktop.enqueue(files.map(f => f.path), validation.data); setFiles([]); openJobs(); }); }
    finally { setStarting(false); }
  };
  const active = state.jobs.find(j => ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(j.state));
  return <>
    <Card title="Your files" description="Audio or video. Everything is processed on your computer." actions={<button disabled={!files.length} onClick={() => setFiles([])}>Clear all</button>}>
      <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={e => {e.preventDefault(); setDragging(true);}} onDragLeave={() => setDragging(false)} onDrop={e => {e.preventDefault(); setDragging(false); const paths = [...e.dataTransfer.files].map(file => window.desktop?.droppedPath(file)).filter(Boolean); if (paths.length) void add(() => window.desktop.addFiles(paths));}}>
        <div className="drop-icon"><Upload size={24}/></div><h3>Drop audio or video here</h3><p>Any media format that FFmpeg can decode</p><button className="primary" disabled={adding || !state.loaded} onClick={() => void add(() => window.desktop.selectFiles())}><Plus size={16}/>{adding ? 'Inspecting files…' : 'Select Files'}</button>
      </div>
      {files.length > 0 && <div className="file-list">{files.map((file,index) => <div className="file-row" key={file.path}><FileAudio size={22} className="accent"/><div className="file-details"><b>{file.name}</b><small title={file.path}>{file.path}</small><span>{duration(file.duration)} · {bytes(file.size)} · {file.mediaType} · {file.audioCodec}{file.videoCodec && ` / ${file.videoCodec}`}{file.resolution && ` · ${file.resolution}`}</span></div><button className="icon-button" title="Move up" disabled={index === 0} onClick={() => move(index,-1)}><ArrowUp size={16}/></button><button className="icon-button" title="Move down" disabled={index === files.length-1} onClick={() => move(index,1)}><ArrowDown size={16}/></button><button className="icon-button" title="Remove file" onClick={() => setFiles(previous => previous.filter(f => f.path !== file.path))}><X size={16}/></button></div>)}</div>}
      {settings.exportAfterTranscription&&<div className="folder-row"><FolderOpen size={18}/><div><small>OUTPUT FOLDER</small><span title={settings.outputDirectory}>{settings.outputDirectory || 'Choose where to save transcripts'}</span></div><button onClick={() => void run(async () => {const directory = await window.desktop.selectDirectory(); if(directory) state.setSettings(previous => ({...previous,outputDirectory:directory}));})}>Choose folder</button></div>}
    </Card>
    <div className="toggle-row"><label><input type="checkbox" checked={jobSettings.diarize} onChange={e=>setSpeakerDetection(e.target.checked)}/> Detect speakers for these files</label><label>Speaker count for these files <input aria-label="Temporary speaker count" type="number" min={1} max={100} step={1} placeholder="Auto" value={speakerOverride===undefined?settings.exactSpeakers??"":speakerOverride??""} onChange={e=>{setSpeakerOverride(e.target.value===""?null:Number(e.target.value));if(e.target.value!=="")setSpeakerDetection(true);}}/></label><small>Applies to this batch only; your saved settings stay unchanged.</small></div><div className="start-bar"><div><b>{files.length} {files.length === 1 ? 'file' : 'files'} ready</b><small>{duration(files.reduce((total,file) => total+file.duration,0))} total · {settings.exportAfterTranscription?(settings.outputFormats.map(f => f.toUpperCase()).join(', ') || 'Choose output formats'):'In-app transcript only'}</small></div><button className="primary big" disabled={!!blockedReason || starting} aria-describedby={blockedReason ? 'transcribe-blocked-reason' : undefined} onClick={() => void start()}><Play size={18}/>{starting ? 'Starting...' : 'Transcribe'}</button></div>
    {blockedReason && <p id="transcribe-blocked-reason" className="transcribe-blocked-reason" role="status">{blockedReason}</p>}
    <details className="transcribe-settings"><summary><b>Transcription settings</b><span>{settings.model} ? {settings.device} ? {settings.language || 'Auto language'} ? {settings.diarize?'Speaker detection on':'Speaker detection off'}</span></summary><div className="transcribe-settings-body"><TranscriptionConfig {...props}/><DiarizationConfig {...props} tokenConfigured={state.tokenConfigured}/><OutputConfig {...props}/></div></details>
    {active && <div className="active-progress"><span>{active.media.name} · {active.message}</span><progress max={1} value={active.progress}/><button onClick={openJobs}>View jobs</button></div>}
  </>;
}
