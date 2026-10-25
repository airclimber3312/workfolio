import { useState } from 'react';
import { CheckCircle2, AlertCircle, RefreshCw, Cpu } from 'lucide-react';
import type { DesktopState } from '../../hooks/useDesktop';
import { Card, bytes } from '../../components/Controls';
export function System({state}: {state: DesktopState}) {
  const [checking,setChecking] = useState(false);
  const [access,setAccess] = useState('Not tested');
  const system=state.system;
  const refresh = async () => {setChecking(true);await state.refreshSystem();setChecking(false);};
  const rows = system ? [['Python',system.python,true],['FFmpeg',system.ffmpeg.version || 'Not found',!!system.ffmpeg.path],...Object.entries(system.packages).map(([name,item]) => [name,item.version || 'Not installed',item.working]),['NVIDIA driver',system.nvidiaDriver ? `Detected (${system.nvidiaDriver})` : system.nvidiaDetected?'Detected':'Not detected',system.nvidiaDetected],...Object.entries(system.cudaRuntimes||{}).map(([name,ready])=>[name==='torch'?'Speaker detection / alignment GPU':name==='live'?'Live caption GPU runtime':'File transcription GPU',ready?'Available (initialization checked when used)':'Unavailable; Auto uses CPU',ready]),['PyTorch CUDA build',system.cudaVersion || 'CPU-only build',system.cuda],['Hugging Face token',state.tokenConfigured ? 'Securely stored' : 'Not configured',state.tokenConfigured],['Diarization model access',access,access.startsWith('Token is valid')]] : [];
  return <><Card title="System diagnostics" description="Check the backend and GPU. No packages are installed or repaired automatically." actions={<button onClick={() => void refresh()} disabled={checking}><RefreshCw size={16} className={checking ? 'spin' : ''}/>{checking ? 'Checking…' : 'Run checks'}</button>}>
    {!system && <div className="empty-state"><Cpu size={36}/><h3>Check your transcription environment</h3><p>Run checks to inspect Python, FFmpeg, WhisperX, CUDA, and audio decoding libraries.</p></div>}
    {system?.gpu && <div className="gpu-banner"><Cpu size={30}/><div><h3>{system.gpu.name}</h3><p>{bytes(system.gpu.free)} available / {bytes(system.gpu.total)} total VRAM</p></div><span className="badge">{system.cudaRuntimes && Object.values(system.cudaRuntimes).every(Boolean)?"CUDA available":Object.values(system.cudaRuntimes||{}).some(Boolean)?"GPU available for some tasks":"GPU detected; runtimes need attention"}</span></div>}
    {rows.map(([name,value,working]) => <div className="system-row" key={String(name)}>{working ? <CheckCircle2 size={18} className="accent"/> : <AlertCircle size={18} className="warning-text"/>}<b>{String(name)}</b><span>{String(value)}</span></div>)}
    {system?.ffmpeg.path && <p className="path-text">FFmpeg: {system.ffmpeg.path}</p>}
    <div className="button-row"><button disabled={!state.tokenConfigured} onClick={() => void state.run(async () => {const result=await window.desktop.token('test');setAccess(result.message);state.setNotice(result.message);})}>Test token / model access</button></div>
  </Card>{!!system?.fixes.length && <Card title="Suggested fixes"><ul className="fix-list">{system.fixes.map((fix,index) => <li key={index}>{fix}</li>)}</ul><p className="muted">Development setup and CUDA installation steps are in README.md. Packaged installations include the Python runtime and FFmpeg.</p></Card>}</>;
}
