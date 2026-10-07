import { useState } from 'react';
import { ArrowDown, ArrowUp, FileAudio, FolderOpen, Plus, Upload, X, Play } from 'lucide-react';
import { settingsSchema, type MediaFile } from '../../../shared/schema';
import type { DesktopState } from '../hooks/useDesktop';
import { Card, bytes, duration } from '../components/Controls';
import { DiarizationConfig, OutputConfig, TranscriptionConfig } from '../components/Configuration';

export function Transcribe({state, openJobs,profileId}: {state: DesktopState; openJobs: () => void;profileId?:string}) {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [adding, setAdding] = useState(false);
  const {settings, setSettings, run} = state;
  const add = async (action: () => Promise<MediaFile[]>) => { setAdding(true); await run(async () => { const result = await action(); setFiles(previous => [...previous, ...result.filter(file => !previous.some(old => old.path === file.path))]); }); setAdding(false); };
  const move = (index: number, delta: number) => setFiles(previous => { const next = [...previous]; [next[index], next[index+delta]] = [next[index+delta], next[index]]; return next; });
  const props = {settings, onChange: setSettings, system: state.system};
  const active = state.jobs.find(j => ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(j.state));
  return <>
    <Card title="Your files" description="Audio or video. Everything is processed on your computer." actions={<button disabled={!files.length} onClick={() => setFiles([])}>Clear all</button>}>
      <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={e => {e.preventDefault(); setDragging(true);}} onDragLeave={() => setDragging(false)} onDrop={e => {e.preventDefault(); setDragging(false); const paths = [...e.dataTransfer.files].map(file => window.desktop?.droppedPath(file)).filter(Boolean); if (paths.length) void add(() => window.desktop.addFiles(paths));}}>
        <div className="drop-icon"><Upload size={24}/></div><h3>Drop audio or video here</h3><p>Any media format that FFmpeg can decode</p><button className="primary" disabled={adding || !state.loaded} onClick={() => void add(() => window.desktop.selectFiles())}><Plus size={16}/>{adding ? 'Inspecting files…' : 'Select Files'}</button>
      </div>
      {files.length > 0 && <div className="file-list">{files.map((file,index) => <div className="file-row" key={file.path}><FileAudio size={22} className="accent"/><div className="file-details"><b>{file.name}</b><small title={file.path}>{file.path}</small><span>{duration(file.duration)} · {bytes(file.size)} · {file.mediaType} · {file.audioCodec}{file.videoCodec && ` / ${file.videoCodec}`}{file.resolution && ` · ${file.resolution}`}</span></div><button className="icon-button" title="Move up" disabled={index === 0} onClick={() => move(index,-1)}><ArrowUp size={16}/></button><button className="icon-button" title="Move down" disabled={index === files.length-1} onClick={() => move(index,1)}><ArrowDown size={16}/></button><button className="icon-button" title="Remove file" onClick={() => setFiles(previous => previous.filter(f => f.path !== file.path))}><X size={16}/></button></div>)}</div>}
      <div className="folder-row"><FolderOpen size={18}/><div><small>OUTPUT FOLDER</small><span title={settings.outputDirectory}>{settings.outputDirectory || 'Choose where to save transcripts'}</span></div><button onClick={() => void run(async () => {const directory = await window.desktop.selectDirectory(); if(directory) setSettings(previous => ({...previous,outputDirectory:directory}));})}>Choose folder</button></div>
    </Card>
    <TranscriptionConfig {...props}/><DiarizationConfig {...props} tokenConfigured={state.tokenConfigured}/><OutputConfig {...props}/>
    <div className="start-bar"><div><b>{files.length} {files.length === 1 ? 'file' : 'files'} ready</b><small>{duration(files.reduce((total,file) => total+file.duration,0))} total · {settings.outputFormats.map(f => f.toUpperCase()).join(', ') || 'Choose output formats'}</small></div><button className="primary big" disabled={!files.length || !settings.outputDirectory || !settingsSchema.safeParse(settings).success || adding} onClick={() => void run(async () => { await window.desktop.saveSettings(settings); await window.desktop.enqueue(files.map(f => f.path),settings,profileId); setFiles([]); openJobs(); })}><Play size={18}/>Transcribe</button></div>
    {active && <div className="active-progress"><span>{active.media.name} · {active.message}</span><progress max={1} value={active.progress}/><button onClick={openJobs}>View jobs</button></div>}
  </>;
}
