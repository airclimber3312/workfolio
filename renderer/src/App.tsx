import { useState } from 'react';
import { version } from '../../package.json';
import { AudioLines, FileAudio, ListChecks, FileText, Database, Cpu, Settings as SettingsIcon, Terminal, ShieldCheck, X, ArrowUpRight } from 'lucide-react';
import { useDesktop } from './hooks/useDesktop';
import { Transcribe } from './pages/Transcribe';
import { Jobs } from './pages/Jobs';
import { Transcript } from './pages/Transcript';
import { Models } from './pages/Models';
import { System } from './pages/System';
import { Settings } from './pages/Settings';
import { Logs } from './pages/Logs';
const pages=[{id:'transcribe',label:'Transcribe',icon:FileAudio,description:'Turn conversations into something you can work with.'},{id:'jobs',label:'Jobs',icon:ListChecks,description:'Follow every file from preparation to finished transcript.'},{id:'transcript',label:'Transcript',icon:FileText,description:'Find the details. Give every voice a name.'},{id:'models',label:'Models',icon:Database,description:'Local models, ready when you need them.'},{id:'system',label:'System',icon:Cpu,description:'Know what your machine can do.'},{id:'settings',label:'Settings',icon:SettingsIcon,description:'Make the workflow your own.'},{id:'logs',label:'Logs',icon:Terminal,description:'Understand what happened, at every stage.'}];
export function App() {
  const state=useDesktop();
  const [page,setPage] = useState('transcribe');
  const [selectedId,setSelectedId] = useState('');
  const [transcriptDirty,setTranscriptDirty] = useState(false);
  const current=pages.find(p => p.id === page)!;
  const queued=state.jobs.filter(j => j.state === 'Queued').length;
  const openTranscript=(id: string) => {if(selectedId !== id && transcriptDirty && !window.confirm('Discard unsaved transcript edits?'))return;setSelectedId(id);setPage('transcript');};
  return <div className="app-shell"><aside className="sidebar"><div className="brand"><span><AudioLines size={25}/></span><div>Meeting<small>TRANSCRIBER</small></div></div><div className="workspace-label">WORKSPACE</div><nav>{pages.map(item => <button key={item.id} className={page === item.id ? 'nav-active' : ''} onClick={() => setPage(item.id)}><item.icon size={19}/>{item.label}{item.id === 'jobs' && queued > 0 && <span className="nav-count">{queued}</span>}</button>)}</nav><div className="sidebar-bottom"><ShieldCheck size={20}/><div><b>Local by design</b><small>Your media stays on this device.<br/>Models download on first use.</small></div></div><div className="version">Meeting Transcriber <span>v{version}</span></div></aside><main className="main-content"><header className="page-header"><div><div className="eyebrow">WORKSPACE / {current.label.toUpperCase()}</div><h1>{current.label === 'Transcribe' ? 'A clearer record of every conversation.' : current.label}</h1><p>{current.description}</p></div><button className="system-pill" onClick={() => setPage('system')}><i className={state.system?.cuda ? 'ready' : ''}/>{state.system?.gpu ? 'GPU available' : 'System status'}<ArrowUpRight size={14}/></button></header>
    {state.error && <div className="alert error" role="alert"><span>{state.error}</span><button aria-label="Dismiss error" onClick={() => state.setError('')}><X size={16}/></button></div>}{state.notice && <div className="alert notice" role="status"><span>{state.notice}</span><button aria-label="Dismiss notice" onClick={() => state.setNotice('')}><X size={16}/></button></div>}
    <div className="page-body"><div hidden={page !== 'transcribe'} className="persistent-page"><Transcribe state={state} openJobs={() => setPage('jobs')}/></div>{page === 'jobs' && <Jobs state={state} openTranscript={openTranscript}/>}<div hidden={page !== 'transcript'} className="persistent-page"><Transcript state={state} selectedId={selectedId} onSelect={setSelectedId} onDirty={setTranscriptDirty}/></div>{page === 'models' && <Models state={state}/>} {page === 'system' && <System state={state}/>} {page === 'settings' && <Settings state={state}/>} {page === 'logs' && <Logs state={state}/>}</div><footer className="app-footer">Powered by WhisperX · {state.settings.device.toUpperCase()} · {state.settings.model}<span aria-live="polite">{state.settingsStatus}</span></footer></main></div>;
}
