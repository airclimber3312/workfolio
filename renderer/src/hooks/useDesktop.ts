import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { defaults, settingsSchema, type Job, type LogEntry, type Settings, type SystemInfo } from '../../../shared/schema';
import type {ModelDownload} from '../../../shared/workspace';

export function useDesktop() {
  const [settings, updateSettings] = useState<Settings>(structuredClone(defaults));
  const currentSettings = useRef(settings);
  const ready = useRef(false);
  const [settingsStatus, setSettingsStatus] = useState('Loading settings…');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [system, setSystem] = useState<SystemInfo>();
  const [tokenConfigured, setTokenConfigured] = useState(false);
  const [storagePath, setStoragePath] = useState('');
  const [error, setError] = useState('');
  const [notice, updateNotice] = useState('');
  const [noticeId,setNoticeId]=useState(0);
  const [noticeKind,setNoticeKind]=useState<'success'|'info'|'error'>('success');
  const setNotice=useCallback((value:string,kind:'success'|'info'|'error'='success')=>{updateNotice(value);setNoticeKind(kind);if(value)setNoticeId(id=>id+1);},[]);
  const [backupProgress,setBackupProgress]=useState<import('../../../shared/backupProgress').BackupProgress|null>(null);
  const [loaded, setLoaded] = useState(false);
  const [downloads,setDownloads]=useState<ModelDownload[]>([]);
  const [modelLibrary,setModelLibrary]=useState<import('../../../shared/modelLibrary').LibraryModel[]>([]);
  const [providerStatus,setProviderStatus]=useState<Awaited<ReturnType<typeof window.desktop.noteProviders>>>();
  const [modelsReady,setModelsReady]=useState(false);
  const [modelDownloads,setModelDownloads]=useState<string[]>([]);
  const refreshModelLibrary=useCallback(async()=>{const models=await window.desktop.modelLibrary();setModelLibrary(models);setModelsReady(true);return models;},[]);
  const downloadLibraryModel=useCallback(async(id:string)=>{setModelDownloads(previous=>[...new Set([...previous,id])]);try{const models=await window.desktop.downloadModel(id);setModelLibrary(models);setModelsReady(true);}finally{setModelDownloads(previous=>previous.filter(model=>model!==id));void refreshModelLibrary().catch(()=>{});}},[refreshModelLibrary]);
  const removeLibraryModel=useCallback(async(id:string)=>{const models=await window.desktop.removeLibraryModel(id);if(models){setModelLibrary(models);setModelsReady(true);}return !!models;},[]);
  const saveVersion = useRef(0);
  const setSettings = useCallback((action: SetStateAction<Settings>,completionNotice:string|false='Settings saved.') => {
    const previous=currentSettings.current;
    const next = typeof action === 'function' ? action(currentSettings.current) : action;
    currentSettings.current = next;
    updateSettings(next);
    if (!ready.current) return;
    const version = ++saveVersion.current;
    const valid = settingsSchema.safeParse(next);
    if (!valid.success) {
      setSettingsStatus('Not saved: ' + valid.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
      return;
    }
    setSettingsStatus('Saving settings…');
    const changedModels=next.model!==previous.model||next.language!==previous.language||next.align!==previous.align||
      next.diarize!==previous.diarize||next.diarizationModel!==previous.diarizationModel;
    void window.desktop.saveSettings(next).then(() => {
      if(changedModels)void refreshModelLibrary().catch(()=>{});

      if (version === saveVersion.current){setSettingsStatus('Settings saved.');if(completionNotice)setNotice(completionNotice);}
    }).catch(error => {
      if (version === saveVersion.current) {
        setSettingsStatus('Settings could not be saved.');
        setError((error as Error).message);
      }
    });
  }, [refreshModelLibrary,setNotice]);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    try { setError(''); return await action(); } catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')); return undefined; }
  }, []);
  useEffect(() => {
    if (!window.desktop) { setError('Open this application in Electron to access files and the local Python backend. Run npm start after building.'); return; }
    let alive = true;
    void run(async () => { const data = await window.desktop.bootstrap(); if (!alive) return; currentSettings.current=data.settings; updateSettings(data.settings); ready.current=true; setSettingsStatus('Settings saved.'); setJobs(data.jobs); setLogs(data.logs); setTokenConfigured(data.tokenConfigured); setStoragePath(data.storagePath); setLoaded(true); });
    const unsubscribe = window.desktop.onUpdate(event => {if(event.notice)setNotice(event.notice,event.noticeKind);if(event.backupProgress!==undefined)setBackupProgress(event.backupProgress); if (event.jobs) setJobs(event.jobs); else if (event.job) {const changed=event.job;setJobs(previous=>previous.map(job=>job.id===changed.id?changed:job));} if (event.log) setLogs(previous => [...previous, event.log!].slice(-1500));if(event.download){const download=event.download;setDownloads(previous=>[download,...previous.filter(d=>d.id!==download.id)].slice(0,25));if(download.status==='completed')setTimeout(()=>setDownloads(previous=>previous.filter(d=>d.id!==download.id||d.status!=='completed')),5000);} });
    return () => { alive = false; unsubscribe(); };
  }, [run]);
  useEffect(() => { document.documentElement.dataset.theme = settings.theme; }, [settings.theme]);
  const refreshSystem = useCallback(() => run(async () => { const result = await window.desktop.system(); setSystem(result); return result; }),[run]);
  useEffect(()=>{if(loaded)void refreshModelLibrary().catch(error=>setError((error as Error).message));},[loaded,refreshModelLibrary]);
  useEffect(()=>{
    if(!loaded)return;
    let active=true;
    void window.desktop.noteProviders().then(status=>{if(active)setProviderStatus(status);}).catch(()=>{if(active)setProviderStatus([]);});
    return ()=>{active=false;};
  },[loaded]);
  useEffect(() => {if(loaded) void refreshSystem();},[loaded,refreshSystem]);
  return {providerStatus,setProviderStatus,backupProgress,settings, setSettings, settingsStatus, jobs, logs, setLogs, system, refreshSystem, tokenConfigured, setTokenConfigured, storagePath, noticeId, noticeKind, error, setError, notice, setNotice, run, loaded,downloads,modelLibrary,modelsReady,refreshModelLibrary,modelDownloads,downloadLibraryModel,removeLibraryModel};
}
export type DesktopState = ReturnType<typeof useDesktop>;
