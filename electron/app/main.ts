import {createInterviewReminders} from "../features/career/reminders";
import {completedActionNotice} from '../features/notifications/actions';
import {attachRendererDiagnostics} from './rendererDiagnostics';
import {renameTranscriptSource} from '../features/transcription/rename';
import {createRecordingToolbar} from '../features/recordings/toolbar';
import {registerTranscriptPlayback} from '../features/transcription/playback';
import {registerTranscriptRelink} from '../features/transcription/relink';
import {extractAudio} from '../features/recordings/format';
import {registerBackup} from '../features/backup/register';
import {registerCareerWorker} from '../features/career/workerService';
import {startJobLinksMcp, type JobLinksMcpOperation} from '../features/career/jobLinksMcp';
import {CloudNotes} from '../features/notes/cloud';
import {CareerRepository} from '../features/career/repository';
import { app, Tray, Menu, Notification, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import {tagsSchema} from '../../shared/tags';
import {audioRecordingFormats} from '../../shared/recordingFormats';
import {noteTitleInstruction,parseGeneratedNote} from '../../shared/generatedNote';
import { Backend } from '../infrastructure/backend';
import {LocalNoteRuntime} from '../features/notes/localRuntime';
import {registerModelLibrary} from '../features/models/register';
import {planTranscriptDeletion} from '../features/transcription/deletion';
import { Queue } from '../features/transcription/queue';
import {defaultWorkspacePaths,moveLegacyWorkspace,rebaseMovedWorkspace} from '../infrastructure/userData';
import { Storage } from '../infrastructure/storage';
import { registerWorkspace } from '../features/recordings/register';
import { formats, settingsSchema, transcriptSchema, type Job, type BackendEvent, type LogEntry, type MediaFile } from '../../shared/schema';

protocol.registerSchemesAsPrivileged(['media','noteasset','profiledoc'].map(scheme=>({scheme,privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}})));
app.commandLine.appendSwitch('lang','en-US');
app.setName('Workfolio');
app.setAppUserModelId('local.meetingtranscriber.desktop');
const profileOverride=!app.isPackaged&&(process.env.WORKFOLIO_PROFILE||process.env.TRANSCRIBER_PROFILE);
const explicitProfile=process.argv.some(argument=>argument==='--user-data-dir'||argument.startsWith('--user-data-dir='));
const workspacePaths=profileOverride||explicitProfile?undefined:defaultWorkspacePaths(app.getPath('appData'));
if(profileOverride){
  const profile=path.resolve(profileOverride);
  fs.mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
}else if(workspacePaths)app.setPath('userData',workspacePaths.root);
let window: BrowserWindow | undefined;
let shuttingDown = false;
let singleInstance=app.requestSingleInstanceLock();
if(singleInstance&&workspacePaths&&workspacePaths.root===workspacePaths.legacy){
  // Chromium holds a file in userData while the singleton lock is held on Windows.
  app.releaseSingleInstanceLock();
  moveLegacyWorkspace(workspacePaths.legacy,workspacePaths.current);
  const {root}=defaultWorkspacePaths(path.dirname(workspacePaths.current));
  app.setPath('userData',root);
  singleInstance=app.requestSingleInstanceLock();
}
if (!singleInstance) app.quit();

app.whenReady().then(async () => {
  if (!singleInstance) return;
  const store = new Storage(app.getPath('userData'));
  if(workspacePaths&&store.root===workspacePaths.current)rebaseMovedWorkspace(store.database,workspacePaths.legacy);
  let settings = store.settings();
  if (!settings.recordingDirectory || !settings.outputDirectory) settings = store.saveSettings({...settings, recordingDirectory: settings.recordingDirectory || path.join(app.getPath('videos'), 'Workfolio'), outputDirectory: settings.outputDirectory || path.join(app.getPath('documents'), 'Workfolio', 'Transcripts')});
  app.once('will-quit',()=>store.database.close());
  const backend = new Backend(store.root, () => settings);
  // System diagnostics load native libraries on the Python main thread.
  const diagnosticsBackend = new Backend(store.root, () => settings);
  // ONNX Runtime CUDA DLLs from diagnostics/file AI must not share a process
  // with sherpa's bundled runtime. Keep streaming recognition isolated.
  const streamingBackend = new Backend(store.root, () => settings, true);
  const noteRuntime=new LocalNoteRuntime(store.root,download=>update({download}),message=>log(message));
  const notesBackend = new Backend(store.root, () => settings, false, true,async(type,data)=>{if(type==='makeNotes'&&modelLibrary.isRemoving())throw new Error('Wait for model deletion to finish.');if(typeof data.model==='string'&&data.model.startsWith('ollama:'))await noteRuntime.ensure(type==='noteModelPrepare');});
  const cloudNotes=new CloudNotes(new CareerRepository(store.database));
  notesBackend.assistant=data=>cloudNotes.generate(data);
  const update = (value: unknown) => { const notice=(value as {notice?:string})?.notice;if(notice&&!shuttingDown&&window&&!window.isVisible()&&Notification.isSupported())new Notification({title:'Workfolio',body:notice}).show();if (window && !window.isDestroyed() && !window.webContents.isCrashed()) window.webContents.send('update', value); };
  const jobStates=new Map<string,string>();
  const runningNotes=new Set<string>();
  const queue = new Queue(store, backend, () => settings, (jobs, progressJob) => {
    if (progressJob) {update({job:progressJob});return;}
    update({jobs});
    for(const job of jobs){
      const previous=jobStates.get(job.id);
      if(previous&&previous!==job.state&&['Completed','Failed','Cancelled'].includes(job.state))
        update({notice:(job.title||job.media.name)+': '+job.state.toLowerCase(),noticeKind:job.state==='Failed'?'error':job.state==='Cancelled'?'info':'success'});
      jobStates.set(job.id,job.state);
    }
    startQueuedNotes(jobs);
  }, message => log(message));
  const readTranscript=(id:string)=>{
    const job=queue.get(id);if(!job.cacheKey)throw new Error('Transcript is not available yet.');
    const value=store.database.transcript(job.cacheKey);if(!value)throw new Error('Cached transcript is unavailable. Retry the job.');
    return {...transcriptSchema.parse(value),file:job.media.path};
  };
  function startQueuedNotes(jobs:Job[]) {
    if(shuttingDown||backupBusy)return;
    for(const job of jobs) {
      const request=job.noteAfterTranscription;
      if(!request||job.state!=='Completed'||!job.transcriptCompletedAt||runningNotes.has(job.id))continue;
      const {id,cacheKey}=job;
      const currentJob=()=>queue.jobs.find(item=>item.id===id&&item.cacheKey===cacheKey&&item.noteAfterTranscription);
      runningNotes.add(id);
      void Promise.resolve().then(async()=>{
        if(!currentJob()||shuttingDown)return;
        let title=request.recordingTitle||job.title||path.parse(job.media.name).name;
        try{
          if(!workspace.hasNote(id)){
            const transcript=readTranscript(id);
            const text=transcript.segments.map(s=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}] ${s.text}`).join('\n');
            if(!text.trim())throw new Error('The transcript contains no speech.');
            const result=await notesBackend.request('makeNotes',{action:request.action,instruction:request.instruction,text,model:job.settings.notesModel,device:job.settings.notesDevice});
            const current=currentJob();
            if(!current||shuttingDown)return;
            const recording=workspace.findRecording(request.recordingId,current.media.path);
            title=recording?.name||title;
            const {body}=parseGeneratedNote(result.text,title);
            workspace.addTranscriptNote(id,title,body,current.tags,id,recording?.id);
          }
          update({notice:`AI note saved for ${title}.`,notesChanged:true});
        }catch(error){
          if(!currentJob()||shuttingDown)return;
          log((error as Error).message,'error',id,'AI notes');
          update({notice:`Could not save the AI note for ${title}. You can try again from Transcript.`,noticeKind:'error'});
        }
        const current=currentJob();
        if(current){delete current.noteAfterTranscription;queue.save();}
      }).finally(()=>{runningNotes.delete(id);startQueuedNotes(queue.jobs);});
    }
  }
  const selected = new Map<string, MediaFile>(queue.jobs.map(j => [j.media.path, j.media]));
  const directories = new Set<string>(queue.jobs.map(j => path.resolve(j.settings.outputDirectory)));
  if (settings.outputDirectory) directories.add(path.resolve(settings.outputDirectory));
  directories.add(path.resolve(settings.recordingDirectory));
  let entries: LogEntry[] = [];
  const logDir = path.join(store.root, 'logs');
  fs.mkdirSync(logDir, {recursive: true});
  const logFile = path.join(logDir, 'diagnostics.jsonl');
  for(const file of [logFile+'.previous',logFile]){
    try{
      const lines=fs.readFileSync(file,'utf8').trim().split('\n').slice(-1500);
      for(const line of lines)try {entries.push(JSON.parse(line));} catch { /* An interrupted write can leave a partial line. */ }
    }catch { /* The log file is created on first use. */ }
  }
  entries=entries.slice(-1500);
  function log(message: string, level: LogEntry['level'] = 'normal', jobId?: string, source?:string) {
    const entry: LogEntry = {time: Date.now(), level, message: backend.redact(message).slice(0, 30000), jobId,source};
    entries.push(entry); entries = entries.slice(-1500);
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, logFile + '.previous');
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
    } catch {entry.message+=' (Diagnostics file could not be written.)';}
    update({log: entry});
  }
  const jobProgressLogs = new Map<string, string>();
  backend.on('event', (event: BackendEvent) => {
    if(event.type==='download')update({download:event.data});
    if (event.type === 'debug') log(event.message || event.details || '', 'debug', event.jobId);
    else if (event.message) {
      if (event.type === 'progress' && event.jobId) {
        const message = (event.stage || '') + ': ' + event.message;
        if (jobProgressLogs.get(event.jobId) !== message) {
          jobProgressLogs.set(event.jobId, message);
          log(event.message, 'normal', event.jobId, 'Transcription');
        }
      } else log(event.message, event.type==='error'?'error':'normal', event.jobId,'Transcription');
    }
    if (event.jobId && ['complete','error','cancelled'].includes(event.type)) jobProgressLogs.delete(event.jobId);
    if (event.details&&event.type!=='debug') log(event.details, 'debug', event.jobId,'Transcription');
  });
  backend.on('exit', (error: Error) => { jobProgressLogs.clear(); if (!shuttingDown) log(error.message); });
  diagnosticsBackend.on('event', (event: BackendEvent) => { if (event.message) log(event.message, 'debug', undefined, 'System diagnostics'); });
  streamingBackend.on('event', (event: BackendEvent) => {
    if(event.type==='download')update({download:event.data});
    if (event.message || event.details) log(event.message || event.details || '', event.type === 'debug' ? 'debug' : 'normal');
  });
  streamingBackend.on('exit', (error: Error) => { if (!shuttingDown) log('Streaming runtime: ' + error.message); });
  notesBackend.on('event', (event: BackendEvent) => { if(event.type==='download')update({download:event.data});if(event.message||event.details)log(event.message||event.details||'',event.type==='debug'?'debug':'normal'); });
  notesBackend.on('exit', (error: Error) => { if(!shuttingDown)log('Notes runtime: '+error.message); });
  const toolbar=createRecordingToolbar(()=>window,value=>update({recordingControl:value}));
  handle('recording:toolbar',rows=>toolbar.update(rows,settings.floatingRecordingToolbar));
  handle('job:rename',(value,name)=>{
   const id=z.string().uuid().parse(value),title=z.string().trim().min(1).max(160).parse(name),job=queue.get(id),old=job.media.path;
   checkFileExtraction(old);
   queue.assertMediaMovable(old);workspace.assertMediaRemovable(old);
   const target=renameTranscriptSource(old,title);
   try{store.database.transaction(()=>{queue.renameSource(id,title,old,target);workspace.relocateMedia(old,target,title);for(const item of queue.jobs)if(item.media.path===target&&item.cacheKey){const data=store.database.transcript(item.cacheKey);if(data)store.database.putTranscript(item.cacheKey,{...data as object,file:target});}});}
   catch(error){if(target!==old)fs.renameSync(target,old);queue.jobs=store.jobs();workspace.reload();update({jobs:queue.jobs,recordingsChanged:true});throw error;}
   const media=selected.get(old);selected.delete(old);if(media)selected.set(target,{...media,path:target,name:path.basename(target)});update({recordingsChanged:true});
  });
  const idSchema = z.string().uuid();
  handle('note:transcript',async value=>{
    const job=queue.get(idSchema.parse(value));if(!job.cacheKey)throw new Error('Transcribe the file first.');
    const transcript=readTranscript(job.id);
    const result=await notesBackend.request('makeNotes',{text:transcript.segments.map((s:any)=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}] ${s.text}`).join('\n'),action:'summary',model:settings.notesModel,device:settings.notesDevice});
    return workspace.addTranscriptNote(job.id,job.title||job.media.name,result.text,job.tags);
  });
  let backupBusy=false,pendingWorkspaceChanges=0;
  const backupBrowseChannels = new Set([
    'bootstrap', 'recordings', 'notes', 'notes:sources', 'notes:providers',
    'transcript:get', 'transcript:playback', 'media:availability', 'clipboard:write',
    'career:snapshot', 'career:batch:snapshot', 'career:application:read',
    'career:generated-documents', 'career:generated-preview', 'career:jobs:preferences',
    'career:calls:profiles', 'career:calls:read', 'models:library', 'recording:toolbar', 'system',
  ]);
  function handle(channel: string, callback: (...args: any[]) => any) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted IPC sender.');
      const readOnly = backupBrowseChannels.has(channel);
      if(backupBusy&&!readOnly)throw new Error('Wait for workspace backup/restore to finish.');
      if(!readOnly)pendingWorkspaceChanges++;
      const started=performance.now();
      const jobId=/^jobs?:/.test(channel)&&typeof args[0]==='string'&&idSchema.safeParse(args[0]).success?args[0]:undefined;
      try {
        const result=await (backupBusy&&channel==='career:calls:read'?callback(true):callback(...args));const notice=completedActionNotice(channel,args,result);
        if(channel==='career:calls:save')void interviewReminders.check();
        if(notice)update({notice:notice.message,noticeKind:notice.kind});
        if(performance.now()-started>=750&&channel!=='live:feed')log('Completed in '+Math.round(performance.now()-started)+' ms','debug',jobId,channel);
        return result;
      } catch (error) {
        const message = error instanceof z.ZodError ? error.issues.map(issue => (issue.path.length?issue.path.join('.')+': ':'')+issue.message).join('; ') : (error as Error).message;
        log(message,'error',jobId,channel);
        throw new Error(backend.redact(message));
      }finally{if(!readOnly)pendingWorkspaceChanges--;}
    });
  }
  async function addFiles(value: unknown) {
    const paths = z.array(z.string().min(1).max(32768)).min(1).max(200).parse(value);
    const results: MediaFile[] = [];
    const errors: string[] = [];
    for (const file of paths) {
      if (!path.isAbsolute(file)) throw new Error('Media paths must be absolute.');
      try { const media: MediaFile = await backend.request('probe', {path: file, settings}); selected.set(media.path, media); results.push(media); }
      catch (error) { const message = `${path.basename(file)}: ${(error as Error).message}`; errors.push(message); log(message); }
    }
    if (errors.length) await dialog.showMessageBox(window!, {type: 'warning', title: 'Some files could not be added', message: errors.slice(0, 10).join('\n')});
    return results;
  }
  function applySettings(value: unknown) {
    const next = settingsSchema.parse(value);
    if (!next.recordingDirectory)next.recordingDirectory=path.join(app.getPath('videos'),'Workfolio');
    if (next.pythonPath !== settings.pythonPath && (queue.busy()||workspace.activeCount())) throw new Error('Finish running jobs and recordings before changing the Python interpreter.');
    if (next.outputDirectory && !directories.has(path.resolve(next.outputDirectory))) throw new Error('Choose the output folder using the folder picker.');
    if (next.recordingDirectory && !directories.has(path.resolve(next.recordingDirectory))) throw new Error('Choose the recording folder using the folder picker.');
    for (const executable of [next.pythonPath, next.ffmpegPath]) if (executable) {
      if (!path.isAbsolute(executable)) throw new Error('Custom executable paths must be absolute.');
      if (!fs.existsSync(executable) || !fs.statSync(executable).isFile()) throw new Error('The configured executable was not found.');
      if (process.platform === 'win32' && path.extname(executable).toLowerCase() !== '.exe') throw new Error('Choose an executable (.exe), not a command or script.');
    }
    const restart = next.pythonPath !== settings.pythonPath;
    const captionsChanged=next.fullscreenCaptions!==settings.fullscreenCaptions||next.captionPosition!==settings.captionPosition||next.captionFontSize!==settings.captionFontSize||next.theme!==settings.theme;
    settings = store.saveSettings(next); nativeTheme.themeSource = settings.theme;if(captionsChanged)playback.settingsChanged();
    if (restart) { backend.restart(); diagnosticsBackend.restart(); streamingBackend.restart(); notesBackend.restart(); }
    void queue.pump(); return settings;
  }
  handle('bootstrap', () => ({settings, jobs: queue.jobs, logs: entries, tokenConfigured: store.tokenConfigured(), storagePath: store.root}));
  handle('clipboard:write', value => { clipboard.writeText(z.string().max(32 * 1024 * 1024).parse(value)); });
  handle('files:select', async () => {
    const selection = await dialog.showOpenDialog(window!, {title: 'Select audio or video files', properties: ['openFile', 'multiSelections'], filters: [{name: 'All files supported by FFmpeg', extensions: ['*']}]});
    return selection.canceled ? [] : addFiles(selection.filePaths);
  });
  handle('files:add', addFiles);
  const extracting=new Set<string>();
  const checkExtraction=(jobId:string)=>{
    if(extracting.has(jobId))throw new Error('Wait for audio extraction to finish.');
  };
  const checkFileExtraction=(file:string)=>{
    for(const id of extracting)if(path.relative(file,queue.get(id).media.path)==='')checkExtraction(id);
  };
  async function saveExtractedAudio(source:MediaFile,value:unknown,overwrite=true) {
    const format=z.enum(audioRecordingFormats).parse(value);
    const extension=path.extname(source.path);
    const stem=path.basename(source.path,extension);
    const filename=stem+(extension.toLowerCase()==='.'+format?'-audio':'')+'.'+format;
    const result=await dialog.showSaveDialog(window!,{
      title:'Save extracted audio',
      defaultPath:path.join(path.dirname(source.path),filename),
      filters:[{name:format.toUpperCase()+' audio',extensions:[format]}]
    });
    if(result.canceled||!result.filePath)return null;
    const bundled=path.join(app.isPackaged?process.resourcesPath:path.join(app.getAppPath(),'resources'),'ffmpeg','ffmpeg.exe');
    try {
      await extractAudio(source.path,result.filePath,format,settings.ffmpegPath||(fs.existsSync(bundled)?bundled:'ffmpeg'),overwrite);
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Choose a new file name for the extracted audio.');
      throw error;
    }
    const [media]=await addFiles([result.filePath]);
    if(!media)throw new Error('The audio was saved but could not be opened by Workfolio.');
    log('Extracted '+format.toUpperCase()+' audio from '+source.name);
    return media;
  }
  handle('files:extractAudio',async(file,value)=>{
    const source=selected.get(z.string().parse(file));
    if(!source||source.mediaType!=='video')throw new Error('Add a video before extracting audio.');
    return saveExtractedAudio(source,value);
  });
  handle('transcript:extractAudio',async(value,format)=>{
    const id=idSchema.parse(value),job=queue.get(id);
    if(!['Completed','Failed','Cancelled'].includes(job.state)||!job.cacheKey||!store.database.transcript(job.cacheKey))
      throw new Error('Wait until the transcript is available.');
    if(job.media.mediaType!=='video'||job.mediaDeleted)throw new Error('Locate the original video before extracting audio.');
    checkExtraction(id);
    extracting.add(id);
    try{
      const media=await saveExtractedAudio(job.media,format,false);
      if(media)queue.addExtractedAudio(id,media);
      return media;
    }finally{extracting.delete(id);}
  });
  handle('directory:select', async () => {
    const selection = await dialog.showOpenDialog(window!, {title: 'Select output directory', properties: ['openDirectory', 'createDirectory']});
    if (selection.canceled) return null;
    directories.add(path.resolve(selection.filePaths[0])); return selection.filePaths[0];
  });
  handle('settings:save', applySettings);
  handle('settings:file', async value => {
    const action = z.enum(['import', 'export']).parse(value);
    if (action === 'export') {
      const result = await dialog.showSaveDialog(window!, {defaultPath: 'workfolio-settings.json', filters: [{name: 'Settings JSON', extensions: ['json']}]});
      if(result.canceled||!result.filePath)return null;
      fs.writeFileSync(result.filePath,JSON.stringify(settings,null,2));
      return settings;
    }
    const result = await dialog.showOpenDialog(window!, {properties: ['openFile'], filters: [{name: 'Settings JSON', extensions: ['json']}]});
    if (result.canceled) return null;
    const file = result.filePaths[0];
    if (fs.statSync(file).size > 1024 * 1024) throw new Error('Settings file is too large.');
    const imported = settingsSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    // Importing paths is explicit; use the native confirmation before trusting executable changes.
    const confirmed = await dialog.showMessageBox(window!, {type: 'question', buttons: ['Import', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Import these settings?', detail: `Python: ${imported.pythonPath || 'Auto'}\nFFmpeg: ${imported.ffmpegPath || 'Auto'}\nOutput: ${imported.outputDirectory || 'None'}`});
    if (confirmed.response !== 0) return null;
    if (imported.outputDirectory) directories.add(path.resolve(imported.outputDirectory));
    if (imported.recordingDirectory) directories.add(path.resolve(imported.recordingDirectory));
    return applySettings(imported);
  });
  handle('token', async (value, token) => {
    const action = z.enum(['save', 'remove', 'test']).parse(value);
    if (action === 'save') store.saveToken(z.string().parse(token));
    if (action === 'remove') store.removeToken();
    if (action === 'test') return backend.request('testToken', {token: store.token(), model: settings.diarizationModel});
    return {configured: store.tokenConfigured(), message: action === 'save' ? 'Token saved securely.' : 'Token removed.'};
  });
  handle('system', () => diagnosticsBackend.request('system', {settings}));
  const modelLibrary=registerModelLibrary(handle,backend,notesBackend,noteRuntime,()=>store.token(),{settings:()=>settings,
    beforeRemove:()=>{if(queue.busy()||queue.jobs.some(job=>job.state==='Queued')||workspace.activeCount()||backend.hasPending()||notesBackend.hasPending()||streamingBackend.hasPending()||career.busy())throw new Error('Finish or cancel recordings, jobs and AI operations before deleting models.');},
    confirmRemove:async model=>(await dialog.showMessageBox(window!,{type:'warning',buttons:['Cancel','Delete model'],defaultId:0,cancelId:0,message:`Delete ${model.name}?`,detail:'This removes downloaded model files. You can download them again from Models. Transcript and note content is kept. Shared speech components are kept when another downloaded model needs them.'+(model.name.startsWith('ollama:')?' This also removes the model from the local Ollama engine, which may be shared with other apps.':'')})).response===1,
    afterRemove:async()=>{await Promise.all([notesBackend.restartAndWait(),streamingBackend.restartAndWait()]);}
  });
  handle('models', () => backend.request('models'));
  handle('models:delete', async name => {
    z.string().max(200).parse(name);
    if (queue.busy()) throw new Error('Finish or cancel running jobs before clearing model caches.');
    const result = await dialog.showMessageBox(window!, {type: 'warning', buttons: ['Cancel', 'Delete model'], defaultId: 0, cancelId: 0, message: `Delete cached ${name}?`, detail: 'Download it again from Models before selecting it.'});
    return result.response === 1 ? backend.request('deleteModel', {name}) : false;
  });
  handle('cache:clear', async () => {
    if (queue.busy() || queue.jobs.some(j => j.state === 'Queued')) throw new Error('Finish or cancel queued jobs before clearing transcript caches.');
    const result = await dialog.showMessageBox(window!, {type: 'warning', buttons: ['Cancel', 'Clear cache'], defaultId: 0, cancelId: 0, message: 'Delete cached transcripts and intermediate results?', detail: 'Exported files remain available. Re-export and resume will require retranscription.'});
    return result.response === 1 ? backend.request('clearCache') : false;
  });
  handle('jobs:enqueue', (paths, config, overrides) => {
    if(modelLibrary.isRemoving())throw new Error('Wait for model deletion to finish.');
    const parsed = settingsSchema.parse(config);
    if (parsed.exportAfterTranscription&&(!parsed.outputDirectory || !directories.has(path.resolve(parsed.outputDirectory)))) throw new Error('Select an output directory.');
    const input = z.array(z.string()).min(1).max(200).parse(paths);
    const media = input.map(file => { const entry = selected.get(file); if (!entry) throw new Error('Add this media file before queueing.'); return entry; });
    const counts=z.record(z.number().int().min(1).max(100).nullable()).parse(overrides??{});
    return queue.enqueue(media, parsed, [], counts);
  });
  handle('jobs:export',(value,config)=>{
    const ids=[...new Set(z.array(idSchema).min(1).max(5000).parse(value))];
    const parsed=settingsSchema.parse(config);
    if(!parsed.outputDirectory||!directories.has(path.resolve(parsed.outputDirectory)))throw new Error('Select an output directory.');
    return queue.exportTranscripts(ids,parsed);
  });
  handle('jobs:action', (id, value, config) => {
    idSchema.parse(id);
    const action = z.enum(['cancel', 'retry', 'retryDiarization', 'export', 'remove']).parse(value);
    if ((action === 'retry' || action === 'retryDiarization') && modelLibrary.isRemoving()) throw new Error('Wait for model deletion to finish.');
    if (action !== 'cancel' && action !== 'export') checkExtraction(id);
    const parsed = config ? settingsSchema.parse(config) : undefined;
    if (parsed && (action==='export'||parsed.exportAfterTranscription) && (!parsed.outputDirectory || !directories.has(path.resolve(parsed.outputDirectory)))) throw new Error('Select an output directory.');
    return queue.action(id, action, parsed);
  });
  const deleteJobs=(jobs:Job[],value:unknown)=>{
    const options=z.union([
      z.object({deleteVideo:z.boolean(),deleteAudio:z.boolean(),deleteTranscript:z.boolean()}).strict(),
      z.object({deleteMedia:z.boolean(),deleteTranscript:z.boolean()}).strict()
    ]).parse(value);
    if(!Object.values(options).some(Boolean))return;
    jobs.forEach(job=>checkExtraction(job.id));
    if(jobs.some(job=>!['Completed','Failed','Cancelled'].includes(job.state)))throw new Error('Cancel jobs and wait for processing to stop before deleting.');
    const ids=new Set(jobs.map(job=>job.id)),outside=queue.jobs.filter(job=>!ids.has(job.id));
    const plans=jobs.map(job=>{const plan=planTranscriptDeletion(store.root,store.database,job,[job,...outside],options);for(const file of plan.files){checkFileExtraction(file);queue.assertMediaMovable(file);workspace.assertMediaRemovable(file);}return plan;});
    for(let index=0;index<jobs.length;index++){
      const job=jobs[index],plan=plans[index];plan.execute();
      store.database.transaction(()=>{
        for(const file of plan.files){workspace.forgetMedia(file);queue.markMediaDeleted(file);}
        if(options.deleteTranscript){workspace.detachTranscript(job.id);queue.remove(job.id);}
      });
      for(const file of plan.files)selected.delete(file);
    }
    if(plans.some(plan=>plan.files.length))update({recordingsChanged:true});
  };
  handle('jobs:delete',(id,value)=>deleteJobs([queue.get(idSchema.parse(id))],value));
  handle('jobs:deleteMany',(ids,value)=>deleteJobs([...new Set(z.array(idSchema).min(1).max(10000).parse(ids))].map(id=>queue.get(id)),value));
  handle('jobs:tags',(id,tags)=>queue.setTags(idSchema.parse(id),tagsSchema.parse(tags)));
  handle('jobs:clear', (value,ids)=>{const jobs=[...new Set(z.array(idSchema).max(10000).parse(ids))].map(id=>queue.get(id));if(jobs.some(job=>job.state!=='Completed'))throw new Error('The selected completed history changed. Reopen the confirmation dialog.');deleteJobs(jobs,value);});
  handle('transcript:get',id=>readTranscript(idSchema.parse(id)));
  handle('transcript:save', async (id, value) => {
    const job = queue.get(idSchema.parse(id)); const transcript = transcriptSchema.parse(value);
    if (['Queued', 'Preparing', 'Transcribing', 'Aligning', 'Diarizing', 'Exporting'].includes(job.state)) throw new Error('Wait for this job to finish before saving edits.');
    if (!job.cacheKey || transcript.file !== job.media.path) throw new Error('Transcript does not match the job.');
    store.database.putTranscript(job.cacheKey,transcript); playback.transcriptChanged(job.id); log('Transcript edits saved. Re-export to update generated files.', 'normal', job.id);
  });
  handle('path:open', async (file, value) => {
    z.string().parse(file); const action = z.enum(['file', 'folder', 'copy']).parse(value);
    const outputFiles = queue.jobs.flatMap(j => j.outputs);
    const folders = queue.jobs.map(j => j.settings.outputDirectory);
    if (!outputFiles.includes(file) && !(action !== 'file' && folders.includes(file))) throw new Error('This path is not a generated output.');
    if (action === 'copy') clipboard.writeText(file);
    else if (action === 'folder') { if (folders.includes(file)) await shell.openPath(file); else shell.showItemInFolder(file); }
    else {
      if (!formats.includes(path.extname(file).slice(1) as typeof formats[number])) throw new Error('Unsupported output type.');
      const error = await shell.openPath(file); if (error) throw new Error(error);
    }
  });
  handle('logs', async value => {
    const action = z.enum(['clear', 'copy', 'save', 'folder']).parse(value);
    if (action === 'clear') { await fs.promises.unlink(path.join(logDir,'ai-responses.jsonl')).catch(error=>{if(error.code!=='ENOENT')throw error;}); entries = []; fs.rmSync(logFile+'.previous',{force:true}); fs.writeFileSync(logFile, ''); update({logs: []}); }
    if (action === 'folder') await shell.openPath(logDir);
    const text = entries.filter(e => settings.debug || e.level !== 'debug').map(e => `${new Date(e.time).toISOString()} [${e.level}]${e.source?' ['+e.source+']':''}${e.jobId?' ['+e.jobId+']':''} ${e.message}`).join('\n');
    if (action === 'copy') clipboard.writeText(text);
    if (action === 'save') { const result = await dialog.showSaveDialog(window!, {defaultPath: 'workfolio-diagnostics.txt'}); if (result.filePath) fs.writeFileSync(result.filePath, text); }
  });
  protocol.handle('media', request => {
    const url=new URL(request.url),id=url.hostname;
    const job = queue.jobs.find(j => j.id === id);
    if (!job) return new Response('Not found', {status: 404});
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    const media=url.pathname==='/audio'?job.audioFiles?.find(audio=>audio.path===url.searchParams.get('path')):job.mediaDeleted?undefined:job.media;
    if(!media)return new Response('Source media is unavailable.',{status:404});
    const file=media.path;
    let size: number;
    try {const stat=fs.statSync(file);if(!stat.isFile())return new Response(null,{status:404});size=stat.size;} catch {return new Response('Source media is unavailable.',{status:404});}
    const types: Record<string,string>={'.webm':media.mediaType==='audio'?'audio/webm':'video/webm','.mp4':'video/mp4','.m4v':'video/mp4','.mov':'video/quicktime','.ogv':'video/ogg','.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.aac':'audio/aac','.ogg':'audio/ogg','.opus':'audio/ogg','.flac':'audio/flac'};
    const headers: Record<string,string>={'Content-Type':types[path.extname(file).toLowerCase()] || 'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'no-store'};
    let start=0,end=size-1,status=200;
    const range=request.headers.get('range');
    if (range) {
      const match=/^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || (!match[1] && !match[2])) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
      start=match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
      end=match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>=size || end<start) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
      status=206;headers['Content-Range']=`bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length']=String(Math.max(0,end-start+1));
    const body=request.method==='HEAD' || !size ? null : Readable.toWeb(fs.createReadStream(file,{start,end})) as ReadableStream<Uint8Array>;
    return new Response(body,{status,headers});
  });
  nativeTheme.themeSource = settings.theme;
  const workspace=registerWorkspace(handle,store.root,store.database,backend,()=>settings,()=>window,async (recording,saveNote,notePreset)=>{
    const preset=settings.notePrompts.find(prompt=>prompt.id===(notePreset??settings.recordingNotePreset));
    if(saveNote&&notePreset&&!preset)throw new Error('The selected note prompt is no longer available. Choose another prompt.');
    const [media]=await addFiles([recording.path]);if(!media?.audioCodec)throw new Error('Recording has no audio to transcribe.');
    const outputDirectory=settings.outputDirectory||settings.recordingDirectory;
    const note:Job['noteAfterTranscription']=saveNote?{
      action:preset?'custom':'summary',
      recordingId:recording.id,
      recordingTitle:recording.name,
      instruction:[preset?.instruction,settings.recordingNotesPrompt,noteTitleInstruction].filter(Boolean).join('\n\n')
    }:undefined;
    directories.add(path.resolve(outputDirectory));
    queue.enqueue([media],{...settings,outputDirectory},recording.tags,{},note);
  },streamingBackend,notesBackend,{beforeMediaDelete:file=>{checkFileExtraction(file);queue.assertMediaMovable(file);},mediaDeleted:file=>{queue.markMediaDeleted(file);selected.delete(file);update({recordingsChanged:true});},beforeRecording:()=>{if(modelLibrary.isRemoving())throw new Error('Wait for model deletion to finish.');},recordingSaved:()=>update({recordingsChanged:true}),noteFinished:(notice,failed)=>update({notice,noticeKind:failed?'error':'success',recordingsChanged:true,notesChanged:!failed}),beforeRename:file=>{checkFileExtraction(file);queue.assertMediaMovable(file);},renamed:(oldPath,newPath)=>{const media=selected.get(oldPath);selected.delete(oldPath);if(media)selected.set(newPath,{...media,path:newPath,name:path.basename(newPath)});queue.relocateMedia(oldPath,newPath);}});
  const career=await registerCareerWorker(handle,store.database,()=>window!,(message,level)=>log(message,level),async()=>{
    if(modelLibrary.isRemoving())throw new Error('Wait for model deletion to finish.');
    await noteRuntime.ensure();
  });
  const interviewReminders=createInterviewReminders({db:store.database,main:()=>window,paused:()=>backupBusy||shuttingDown,snapshot:career.reminderSnapshot,payload:career.reminderPayload,register:handle,log:message=>log(message)});
  const jobLinksOperation = async (operation: JobLinksMcpOperation, ...args: unknown[]) => {
    if (backupBusy || shuttingDown) throw new Error("Workfolio is temporarily unavailable.");
    try { return await career.jobLinksMcp(operation, ...args); }
    catch (error) { throw new Error(backend.redact((error as Error).message)); }
  };
  let jobLinksServer: ReturnType<typeof startJobLinksMcp> | undefined;
  try {
    let mcpToken = process.env.WORKFOLIO_MCP_TOKEN;
    if (!mcpToken && process.platform === "win32" && !profileOverride && !explicitProfile && process.env.LOCALAPPDATA) {
      const tokenFile = path.join(process.env.LOCALAPPDATA, "Workfolio", "MCP", "token");
      try { mcpToken = fs.readFileSync(tokenFile, "utf8").trim(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    if (mcpToken) {
      jobLinksServer = startJobLinksMcp({
        port: Number(process.env.WORKFOLIO_MCP_PORT || 47451), token: mcpToken,
        version: app.getVersion(), invoke: jobLinksOperation,
      });
      jobLinksServer.on("error", error => log("Job Links MCP could not listen. " + error.message, "error"));
      jobLinksServer.on("listening", () => log("Job Links MCP is listening on localhost."));
    }
  } catch (error) { log("Job Links MCP could not start. " + (error as Error).message, "error"); }
  async function runDailyJobLinks() {
    if (backupBusy || shuttingDown) return;
    try { await jobLinksOperation("run-due"); }
    catch (error) { if (!shuttingDown) log("Daily Job Links sync. " + (error as Error).message, "error"); }
  }
  const dailyJobLinksTimer = setInterval(() => void runDailyJobLinks(), 60000);
  dailyJobLinksTimer.unref();
  void runDailyJobLinks();
  app.once('will-quit',()=>{
    clearInterval(dailyJobLinksTimer); jobLinksServer?.close(); jobLinksServer?.closeAllConnections();
    void career.close();
  });
  protocol.handle('profiledoc', request => career.profileDocumentResponse(request));
  const assertIdle=()=>{if(career.busy()||queue.busy()||queue.jobs.some(j=>j.state==='Queued')||runningNotes.size||workspace.activeCount()||backend.hasPending()||notesBackend.hasPending()||streamingBackend.hasPending()||pendingWorkspaceChanges>1)throw new Error('Finish recordings, jobs, downloads and AI operations before backup or restore.');};
  const playback=registerTranscriptPlayback(handle,()=>settings,readTranscript);
  registerTranscriptRelink(handle,queue,store.database,backend,()=>settings,()=>window!,selected,checkExtraction);
  handle('media:availability',(kind,value,audioPath)=>{
    const type=z.enum(['job','recording','job-audio']).parse(kind),id=idSchema.parse(value);
    const job=type==='recording'?undefined:queue.get(id);
    if(type==='job'&&job?.mediaDeleted)return {available:false,message:'The original media was deleted. Your saved transcript and notes are still available.'};
    const file=type==='job-audio'?job?.audioFiles?.find(audio=>audio.path===audioPath)?.path:job?job.media.path:store.database.list<import('../../shared/workspace').Recording>('recordings').find(r=>r.id===id)?.path;
    if(!file)throw new Error('Media history entry not found.');
    try{const stat=fs.statSync(file);if(stat.isFile()){if(!stat.size)return {available:false,message:'The video/audio file is empty and cannot be played. Your saved transcript and notes are still available.'};return {available:true,message:''};}}catch{}
    return {available:false,message:'The original video/audio file could not be found. It may have been deleted, moved, or its drive may be disconnected. Your saved transcript and notes are still available.'};
  });
  registerBackup(handle,{database:store.database,window:()=>window!,assertIdle,lock:value=>{backupBusy=value;},notify:value=>update({backupProgress:value}),restored:async next=>{
    await career.reload();
    settings=next;nativeTheme.themeSource=settings.theme;
    directories.add(path.resolve(settings.recordingDirectory));directories.add(path.resolve(settings.outputDirectory));
    queue.jobs=store.jobs();workspace.reload();selected.clear();for(const job of queue.jobs)selected.set(job.media.path,job.media);
    backend.restart();diagnosticsBackend.restart();streamingBackend.restart();notesBackend.restart();
  }});
  const createWindow = () => {
    const icon = app.isPackaged ? path.join(process.resourcesPath,'icon.ico') : path.join(app.getAppPath(),'resources','icon.ico');
    window = new BrowserWindow({width: 1440, height: 960, minWidth: 1080, minHeight: 720, icon, backgroundColor: '#111519', title: 'Workfolio', autoHideMenuBar: true, webPreferences: {preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, plugins: true, backgroundThrottling:false}});
    attachRendererDiagnostics(window.webContents, message => log(message));
    window.webContents.on('render-process-gone',()=>{
      if(shuttingDown)return;
      toolbar.update([],false);
      try{
        const count=workspace.recoverInterruptedRecordings();
        if(count)log(`Preserved ${count} interrupted recording session(s).`);
      }catch(error){log('Could not save interrupted recording status: '+(error as Error).message);}
    });
    if (process.platform === 'win32') window.setAppDetails({appId:'local.meetingtranscriber.desktop',appIconPath:icon,appIconIndex:0,relaunchDisplayName:'Workfolio',relaunchCommand:app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${app.getAppPath()}"`});
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    window.once('ready-to-show',()=>{window?.show();window?.focus();});
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
    workspace.attach();playback.attach(window);
    window.on('close',event=>{if(shuttingDown)return;event.preventDefault();if(settings.closeBehavior==='tray'){window?.hide();return;}if(backupBusy)return;if(workspace.activeCount()){void dialog.showMessageBox(window!,{type:'question',buttons:['Keep running','Quit and retain captured media'],defaultId:0,cancelId:0,message:'Recording or saving is still in progress.',detail:'Stop recordings first to finalize transcripts and AI notes.'}).then(result=>{if(result.response===1)app.quit();});}else app.quit();});
    if (!app.isPackaged && process.env.TRANSCRIBER_DEV === '1') void window.loadURL('http://127.0.0.1:5173');
    else void window.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
    window.on('closed', () => { window = undefined; });
  };
  const tray=new Tray(app.isPackaged?path.join(process.resourcesPath,'icon.ico'):path.join(app.getAppPath(),'resources','icon.ico'));
  tray.setToolTip('Workfolio ? recording, transcription and notes');
  const showWindow=()=>{
    if(!window)createWindow();
    if(window?.webContents.isCrashed())window.webContents.reload();
    if(window?.isMinimized())window.restore();window?.show();window?.focus();
  };
  const quitFromTray=async()=>{if(backupBusy)return;if(workspace.activeCount()){const result=await dialog.showMessageBox({type:'question',buttons:['Keep running','Quit and retain captured media'],defaultId:0,cancelId:0,message:'Recording or saving is still in progress.',detail:'Stop recordings first to finalize media, live transcripts and notes.'});if(result.response!==1)return;}app.quit();};
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Workfolio',click:showWindow},{type:'separator'},{label:'Quit Workfolio',click:()=>void quitFromTray()}]));
  tray.on('double-click',showWindow);tray.on('click',showWindow);
  app.once('will-quit',()=>{toolbar.destroy();tray.destroy();});
  createWindow();
  startQueuedNotes(queue.jobs);
  app.on('second-instance', showWindow);
  app.on('activate', () => { if (!window || window.webContents.isCrashed()) showWindow(); });
  app.on('before-quit', event => {
    if(backupBusy){event.preventDefault();return;}
    if (shuttingDown) return;
    event.preventDefault(); shuttingDown = true; interviewReminders.destroy(); toolbar.destroy(); queue.shutdown();
    workspace.shutdown();
    const children = new Set([backend.stop(), diagnosticsBackend.stop(), streamingBackend.stop(),notesBackend.stop(),noteRuntime.stop()].filter(child => child !== undefined));
    if (!children.size) { app.quit(); return; }
    const timer = setTimeout(() => {
      for (const child of children) {
        if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, shell: false});
        else child.kill('SIGTERM');
      }
      app.quit();
    }, 5000);
    for (const child of children) child.once('exit', () => { children.delete(child); if (!children.size) { clearTimeout(timer); app.quit(); } });
  });
}).catch(error=>{dialog.showErrorBox('Unable to open Workfolio',(error as Error).message);app.quit();});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
