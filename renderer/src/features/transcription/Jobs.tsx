import { useEffect, useState } from 'react';
import { FolderOpen, RotateCcw, X, FileText, Download, Trash2 } from 'lucide-react';
import type { Job } from '../../../../shared/schema';
import type { DesktopState } from '../../hooks/useDesktop';
import { Card, duration } from '../../components/Controls';

export function exportSettings(job: Job, state: DesktopState) {
  const current = state.settings;
  return {...job.settings, outputDirectory: current.outputDirectory || job.settings.outputDirectory, outputFormats: current.outputFormats, namingTemplate: current.namingTemplate, overwrite: current.overwrite, txt: current.txt, subtitles: current.subtitles, json: current.json, columns: current.columns};
}
export function Jobs({state, openTranscript}: {state: DesktopState; openTranscript: (id: string) => void}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {const timer = setInterval(() => setNow(Date.now()),1000); return () => clearInterval(timer);},[]);
  const jobs = state.jobs;
  const completed = jobs.filter(j => j.state === 'Completed').length;
  const total = jobs.length;
  return <>
    <div className="stat-grid"><div><small>FILES IN QUEUE</small><strong>{jobs.filter(j => j.state === 'Queued').length}</strong></div><div><small>PROCESSING</small><strong>{jobs.filter(j => ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(j.state)).length}</strong></div><div><small>COMPLETED</small><strong>{completed}<span> / {total}</span></strong></div><div><small>OVERALL PROGRESS</small><strong>{total ? Math.round(jobs.reduce((sum,j) => sum+j.progress,0)/total*100) : 0}%</strong></div></div>
    <Card title="Job queue" description={`Up to ${state.settings.concurrency} heavy job${state.settings.concurrency > 1 ? 's' : ''} at a time. Successful stages are cached.`} actions={<button onClick={() => void state.run(() => window.desktop.clearCompleted())} disabled={!completed}>Clear completed</button>}>
      {!jobs.length && <div className="empty-state"><FileText size={36}/><h3>Your queue is empty</h3><p>Add audio or video on the Transcribe page.</p></div>}
      <div className="jobs-list">{jobs.map(job => {
        const active = ['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(job.state);
        const elapsed = job.startedAt ? ((job.endedAt || now)-job.startedAt)/1000 : 0;
        const retryDiarization = () => state.run(() => window.desktop.jobAction(job.id,'retryDiarization',{...exportSettings(job,state),diarize:true,diarizationModel:state.settings.diarizationModel,minSpeakers:state.settings.minSpeakers,maxSpeakers:state.settings.maxSpeakers,exactSpeakers:state.settings.exactSpeakers}));
        return <article key={job.id} className="job-card"><div className="job-top"><div><h3>{job.media.name}</h3><p>{duration(job.media.duration)} · {job.settings.model} · {job.settings.device} · {job.settings.diarize ? 'Speaker detection on' : 'No speaker detection'}</p></div><span className={`badge state-${job.state.toLowerCase()}`}>{job.state}</span></div>
          <div className="progress-row"><progress value={job.progress} max={1}/><span>{Math.round(job.progress*100)}%</span></div><div className="job-message"><span className={job.error ? 'warning-text' : ''}>{job.message}</span><small>Elapsed {duration(elapsed)}</small></div><small className="path-text">{job.settings.outputDirectory}</small>
          <div className="button-row">
            {(active || job.state === 'Queued') && <button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'cancel'))}><X size={14}/>Cancel</button>}
            {!active && job.state !== 'Queued' && <button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'retry'))}><RotateCcw size={14}/>Retry job</button>}
            {job.cacheKey && !active && job.state !== 'Queued' && <><button onClick={() => openTranscript(job.id)}><FileText size={14}/>Review transcript</button><button onClick={() => void retryDiarization()}><RotateCcw size={14}/>Retry diarization</button><button onClick={() => void state.run(() => window.desktop.jobAction(job.id,'export',exportSettings(job,state)))}><Download size={14}/>{job.state === 'Failed' && job.stage === 'exporting' ? 'Retry export' : 'Export selected formats'}</button></>}
            <button title="Open output folder" onClick={() => void state.run(() => window.desktop.openPath(job.settings.outputDirectory,'folder'))}><FolderOpen size={14}/>Output folder</button>
            {!active && <button className="icon-button" title="Remove job" onClick={() => void state.run(() => window.desktop.jobAction(job.id,'remove'))}><Trash2 size={14}/></button>}
          </div>
          {!!job.outputs.length && <details><summary>{job.outputs.length} generated files</summary>{job.outputs.map(file => <div className="generated-file" key={file}><span title={file}>{file}</span><button onClick={() => void state.run(() => window.desktop.openPath(file,'file'))}>Open File</button><button onClick={() => void state.run(() => window.desktop.openPath(file,'folder'))}>Open Folder</button><button onClick={() => void state.run(() => window.desktop.openPath(file,'copy'))}>Copy Path</button></div>)}</details>}
        </article>;
      })}</div>
    </Card>
  </>;
}
