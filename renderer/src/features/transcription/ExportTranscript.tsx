import {useState} from 'react';
import type {Job} from '../../../../shared/schema';
import {settingsSchema} from '../../../../shared/schema';
import type {DesktopState} from '../../hooks/useDesktop';
import {OutputConfig} from './Configuration';
import {exportSettings} from './Jobs';

export function ExportTranscript({job,state,beforeExport,onClose}:{job:Job;state:DesktopState;beforeExport:()=>Promise<void>;onClose:()=>void}){
 const [settings,setSettings]=useState(()=>exportSettings(job,state)),[busy,setBusy]=useState(false);
 const valid=settingsSchema.safeParse(settings).success&&!!settings.outputDirectory.trim();
 return <div className="modal-backdrop"><div className="modal export-modal" role="dialog" aria-modal="true" aria-label="Export transcript"><h2>Export transcript</h2><p>Save selected file formats from the existing transcript.</p><div className="folder-row"><div><small>OUTPUT FOLDER</small><span>{settings.outputDirectory||'Choose an output folder'}</span></div><button onClick={()=>void state.run(async()=>{const directory=await window.desktop.selectDirectory();if(directory)setSettings(value=>({...value,outputDirectory:directory}));})}>Choose folder</button></div><OutputConfig settings={settings} onChange={setSettings} manual/><div className="button-row"><button disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy||!valid} onClick={()=>{setBusy(true);void state.run(async()=>{await beforeExport();await window.desktop.jobAction(job.id,'export',settings);onClose();state.setNotice('Export queued. Generated files appear in Queue & history.');}).finally(()=>setBusy(false));}}>{busy?'Starting...':'Export files'}</button></div></div></div>;
}
