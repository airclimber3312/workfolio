import {isCompletedTranscript} from '../features/transcription/transcriptAvailability';
import {Toasts} from '../components/Toasts';
import {InterviewWorkspace} from '../features/career/InterviewWorkspace';
import {CareerWorkspace} from '../features/career/CareerWorkspace';
import { useEffect, useState } from 'react';
import { readNavigationShortcuts } from '../features/settings/WorkspaceNavigationSettings';
import { version } from '../../../package.json';
import brandIcon from '../../../resources/icon.png';
import { CalendarDays, UsersRound, PanelLeftClose, PanelLeftOpen, LayoutDashboard, Mic, StickyNote, FileAudio, FileText, Database, Cpu, Settings as SettingsIcon, Terminal, ShieldCheck, X, ArrowUpRight, Plus, ArrowRight } from 'lucide-react';
import { useDesktop } from '../hooks/useDesktop';
import { TranscriptionWorkspace } from '../features/transcription/TranscriptionWorkspace';
import { Transcript } from '../features/transcription/Transcript';
import {ModelAvailabilityProvider} from '../features/models/ModelAvailability';
import { Models } from '../features/models/Models';
import { System } from '../features/diagnostics/System';
import {Downloads} from '../components/Downloads';
import { Settings } from '../features/settings/Settings';
import { Logs } from '../features/diagnostics/Logs';
import { Studio } from '../features/recordings/Studio';
import { Notes } from '../features/notes/Notes';
import { useRecorder } from '../features/recordings/useRecorder';
import { bytes } from '../components/Controls';
const backupBytes = (value: number) => value >= 1024 ** 2 ? bytes(value)
  : value >= 1024 ? `${(value / 1024).toFixed(1)} KB` : `${value} B`;
const pages=[{id:'career',label:'Profiles & applications',icon:UsersRound,description:'Career profiles, tailored documents, and every application in view.'},{id:'interviews',label:'Interviews',icon:CalendarDays,description:'Calendar, interview rounds, and call history for every profile.'},{id:'home',label:'Overview',icon:LayoutDashboard,description:'Profiles, interviews, recordings, and transcripts.'},{id:'studio',label:'Recording studio',icon:Mic,description:'Capture conversations. Keep your attention in the room.'},{id:'notes',label:'Notes',icon:StickyNote,description:'Your thoughts, meeting notes, and next steps.'},{id:'transcribe',label:'Transcribe',icon:FileAudio,description:'Import media, follow your queue, and find past transcripts.'},{id:'transcript',label:'Transcript',icon:FileText,description:'Read the conversation, with room to follow the thread.'},{id:'settings',label:'Settings',icon:SettingsIcon,description:'Make Workfolio work for you.'},{id:'models',label:'Models',icon:Database,description:'Free models for local transcription.'},{id:'system',label:'System',icon:Cpu,description:'Your machine and local runtimes.'},{id:'logs',label:'Logs',icon:Terminal,description:'Details when you need them.'}];
export function App() {
  const state=useDesktop();
  const recorder=useRecorder(state);
  const [page,setPage] = useState('home');
  const [shortcuts, setShortcuts] = useState(() => readNavigationShortcuts(pages));
  const saveShortcuts = (values: string[]) => {
    try { localStorage.setItem('workfolio.navigationShortcuts', JSON.stringify(values)); setShortcuts(values); }
    catch { state.setError('Could not save navigation shortcuts.'); }
  };
  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.defaultPrevented || event.repeat) return;
      const match = /^Digit([1-9])$/.exec(event.code); const destination = match ? shortcuts[Number(match[1]) - 1] : '';
      if (destination && pages.some(item => item.id === destination)) { event.preventDefault(); setPage(destination); }
    };
    window.addEventListener('keydown', navigate); return () => window.removeEventListener('keydown', navigate);
  }, [shortcuts]);
  const [transcriptionTab,setTranscriptionTab]=useState<'new'|'history'>('new');
  const openJobs=()=>{setTranscriptionTab('history');setPage('transcribe');};
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => { try { return localStorage.getItem('workfolio.sidebarCollapsed') === 'true'; } catch { return false; } });
  const toggleSidebar = () => setSidebarCollapsed(previous => { const next = !previous; try { localStorage.setItem('workfolio.sidebarCollapsed', String(next)); } catch { /* Storage can be unavailable. */ } return next; });
  const [selectedId,setSelectedId] = useState('');
  const [reviewRevision,setReviewRevision]=useState(0);
  const [transcriptDirty,setTranscriptDirty] = useState(false);
  const current=pages.find(p => p.id === page)!;
  const queued=state.jobs.filter(j => j.state === 'Queued').length;
  const [assistantOpen,setAssistantOpen]=useState(false);
  const openTranscript=(id: string,assistant=false) => {if(!isCompletedTranscript(state.jobs.find(job=>job.id===id))){openJobs();return;}if(selectedId !== id && transcriptDirty && !window.confirm('Discard unsaved transcript edits?'))return;if(selectedId!==id||!transcriptDirty)setReviewRevision(value=>value+1);setSelectedId(id);setAssistantOpen(assistant);setPage('transcript');};
  return <ModelAvailabilityProvider state={state} open={()=>setPage('models')}><div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}><aside className="sidebar"><button className="sidebar-toggle" aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!sidebarCollapsed} onClick={toggleSidebar}>{sidebarCollapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}</button><div className="brand"><span><img className="brand-icon" src={brandIcon} alt=""/></span><div>Workfolio</div></div><div className="workspace-label">YOUR WORKSPACE</div><nav>{pages.map(item => <div key={item.id}>{item.id==='transcribe'&&<div className="workspace-label nav-divider">TRANSCRIPTION</div>}{item.id==='settings'&&<div className="workspace-label nav-divider">PREFERENCES</div>}<button aria-label={item.label} title={item.label + (shortcuts.includes(item.id) ? ` (Ctrl+${shortcuts.indexOf(item.id) + 1})` : "")} aria-current={page === item.id ? 'page' : undefined} className={page === item.id ? 'nav-active' : ''} onClick={() => setPage(item.id)}><item.icon size={18}/><span className="nav-label">{item.label}</span>{shortcuts.includes(item.id) && <kbd className="nav-shortcut">^{shortcuts.indexOf(item.id) + 1}</kbd>}{item.id === 'transcribe' && queued > 0 && <span className="nav-count">{queued}</span>}{item.id==='studio'&&recorder.active.length>0&&<span className="nav-count recording-count">{recorder.active.length}</span>}</button></div>)}</nav><div className="sidebar-bottom"><ShieldCheck size={19}/><div><b>A workspace of your own</b><small>Local records, recordings and notes.<br/>Connected services when you choose.</small></div></div><div className="version">Workfolio <span>v{version}</span></div></aside><main className={`main-content ${page === 'interviews' ? 'interview-page' : ''}`}><header className="page-header"><div><div className="eyebrow">PERSONAL WORKSPACE <span>/</span> {current.label.toUpperCase()}</div><h1>{current.label}</h1><p>{current.description}</p></div><button className="system-pill" onClick={() => setPage('system')}><i className={state.system?.cuda ? 'ready' : ''}/>{state.system?.gpu ? 'GPU available' : 'Local workspace'}<ArrowUpRight size={14}/></button></header>
    <Toasts state={state}/>
    {state.backupProgress && <section className="workspace-backup-progress" aria-label="Workspace backup and restore">
      <div className="workspace-backup-progress-heading">
        <strong role="status">{state.backupProgress.stage}</strong>
        {state.backupProgress.total > 0 && <span>{Math.min(100, Math.floor(100 * state.backupProgress.done / state.backupProgress.total))}%</span>}
      </div>
      <progress aria-label={state.backupProgress.stage} max={state.backupProgress.total || 1}
        value={state.backupProgress.total ? state.backupProgress.done : undefined}/>
      {state.backupProgress.total > 0 && <small>{state.backupProgress.unit === 'bytes'
        ? `${backupBytes(state.backupProgress.done)} of ${backupBytes(state.backupProgress.total)}`
        : `${state.backupProgress.done.toLocaleString()} of ${state.backupProgress.total.toLocaleString()} ${state.backupProgress.unit === 'records' ? 'records' : 'files'}`}</small>}
    </section>}
    <Downloads downloads={state.downloads}/><div className="page-body">
    {page==='home'&&<>
      <section className="overview-hero overview-welcome">
        <div><h2>Workfolio</h2><p>Manage applications, prepare for interviews, and turn recordings into searchable transcripts.</p>
          <div className="button-row"><button className="primary big" onClick={()=>setPage('career')}><UsersRound size={16}/>Open profiles<ArrowRight size={16}/></button>
          <button className="big" onClick={()=>setPage('studio')}><Mic size={16}/>Recording studio</button></div>
        </div>
        <div className="overview-queue">
          <button onClick={openJobs}><strong>{queued}</strong><span>Queued jobs</span></button>
          <button onClick={()=>setPage('studio')}><strong>{recorder.active.length}</strong><span>Active recordings</span></button>
        </div>
      </section>
      <div className="overview-cards">{[
        {id:'interviews',label:'Interviews',text:'See upcoming calls and follow each round.',icon:CalendarDays,color:'blue'},
        {id:'transcribe',label:'Audio & video',text:'Transcribe a file or extract its audio.',icon:FileAudio,color:'pink'},
        {id:'notes',label:'Notes',text:'Write notes or generate a draft with a saved prompt.',icon:StickyNote,color:'amber'},
      ].map(item=><button key={item.id} className={`overview-card ${item.color}`} onClick={()=>{if(item.id==='transcribe')setTranscriptionTab('new');setPage(item.id);}}>
        <span><item.icon size={22}/></span><h3>{item.label}</h3><p>{item.text}</p><ArrowUpRight size={18}/>
      </button>)}</div>
      <section className="card"><div className="card-heading"><h2>Recent transcription jobs</h2><button onClick={()=>{setTranscriptionTab('new');setPage('transcribe');}}><Plus size={16}/>Import audio or video</button></div>
        {state.jobs.length?[...state.jobs].sort((a,b)=>b.createdAt-a.createdAt).slice(0,4).map(job=><button className="recent-job" key={job.id} onClick={()=>isCompletedTranscript(job)?openTranscript(job.id):openJobs()}>
          <FileAudio size={20}/><div><b>{job.title||job.media.name}</b><small>{new Date(job.createdAt).toLocaleDateString('en-US')} / {job.settings.model}</small></div>
          <span className="badge">{job.state}</span><ArrowUpRight size={17}/>
        </button>):<p>No transcription jobs yet.</p>}
      </section>
    </>}
    <div hidden={page!=='career'} className="persistent-page">{state.loaded&&<CareerWorkspace state={state} visible={page==='career'}/>}</div>
    {page==='interviews'&&state.loaded&&<InterviewWorkspace/>}
    {page==='studio'&&<Studio state={state} recorder={recorder} openSettings={()=>setPage('settings')} openJobs={()=>openJobs()}/>}
    <div hidden={page!=='notes'} className="persistent-page">{state.loaded&&<Notes state={state} visible={page==='notes'}/>}</div>
    <div hidden={page !== 'transcribe'} className="persistent-page"><TranscriptionWorkspace state={state} tab={transcriptionTab} onTab={setTranscriptionTab} openTranscript={openTranscript} visible={page==='transcribe'}/></div><div hidden={page !== 'transcript'} className="persistent-page"><Transcript visible={page==='transcript'} state={state} selectedId={selectedId} reviewRevision={reviewRevision} assistantOpen={assistantOpen} onSelect={id=>{setAssistantOpen(false);setSelectedId(id);if(id&&!transcriptDirty)setReviewRevision(value=>value+1);}} onDirty={setTranscriptDirty}/></div>{page === 'models' && <Models state={state}/>} {page === 'system' && <System state={state}/>} {page === 'settings' && <Settings state={state} pages={pages} shortcuts={shortcuts} onShortcutsChange={saveShortcuts}/>} {page === 'logs' && <Logs state={state}/>}</div><footer className="app-footer">WORKFOLIO · Your personal workspace<span aria-live="polite">{state.settingsStatus}</span></footer></main></div></ModelAvailabilityProvider>;
}
