import {useState} from 'react';
import type {Job} from '../../../../shared/schema';
import {settingsSchema} from '../../../../shared/schema';
import type {DesktopState} from '../../hooks/useDesktop';
import {OutputConfig} from './Configuration';
function exportSettings(job: Job, state: DesktopState) {
  const current = state.settings;
  return {...job.settings, exportAfterTranscription:true, outputDirectory: current.outputDirectory || job.settings.outputDirectory, outputFormats: current.outputFormats, namingTemplate: current.namingTemplate, overwrite: current.overwrite, txt: current.txt, subtitles: current.subtitles, json: current.json, columns: current.columns};
}


type Props={state:DesktopState;onClose:()=>void} & ({job:Job;beforeExport:()=>Promise<void>;jobs?:never}|{jobs:Job[];job?:never;beforeExport?:()=>Promise<void>});

export function ExportTranscript({job,jobs,state,beforeExport,onClose}:Props){
 const targets=jobs??[job];
 const [settings,setSettings]=useState(()=>exportSettings(targets[0],state)),[busy,setBusy]=useState(false);
 const valid=settingsSchema.safeParse(settings).success&&!!settings.outputDirectory.trim();
 return <div className="modal-backdrop"><div className="modal export-modal" role="dialog" aria-modal="true" aria-label={targets.length===1?'Export transcript':'Export transcripts'}><h2>{targets.length===1?'Export transcript':'Export transcripts'}</h2><p>Save selected formats for {targets.length} {targets.length===1?'transcript':'transcripts'}. {targets.length>1&&'Matching filenames get a numbered suffix.'}</p><div className="folder-row"><div><small>OUTPUT FOLDER</small><span>{settings.outputDirectory||'Choose an output folder'}</span></div><button onClick={()=>void state.run(async()=>{const directory=await window.desktop.selectDirectory();if(directory)setSettings(value=>({...value,outputDirectory:directory}));})}>Choose folder</button></div><OutputConfig settings={settings} onChange={setSettings} manual allowOverwrite={targets.length===1}/><div className="button-row"><button disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy||!valid} onClick={()=>{setBusy(true);void state.run(async()=>{await beforeExport?.();await window.desktop.exportTranscripts(targets.map(target=>target.id),settings);onClose();state.setNotice('Export queued separately from transcription. See Queue & history for progress.');}).finally(()=>setBusy(false));}}>{busy?'Starting...':'Export files'}</button></div></div></div>;
}
