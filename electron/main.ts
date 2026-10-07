import {WorkspaceNotifications} from './workspace/notifications';
import {randomUUID,createHash} from 'node:crypto';
import {LiveService} from './live/service';
import {RecordingFinalizer} from './live/finalize';
import {mediaResponse} from './media-response';
import {WorkspaceService} from './workspace/service';
import {Repository} from './workspace/repository';
import {Vault} from './workspace/vault';
import {ProviderService} from './providers/service';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { Backend } from './backend';
import { Queue } from './queue';
import { Storage } from './storage';
import { formats, settingsSchema, transcriptSchema, type BackendEvent, type LogEntry, type MediaFile, type Transcript, type Job } from '../shared/schema';

protocol.registerSchemesAsPrivileged(['media','recording'].map(scheme=>({scheme,privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}})));
app.setName('Workfolio');
if(process.platform==='win32')app.setAppUserModelId('local.meetingtranscriber.desktop');
if (!app.isPackaged && process.env.TRANSCRIBER_PROFILE) { const profile=path.resolve(process.env.TRANSCRIBER_PROFILE);fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile); }
else if (!process.argv.some(argument => argument === '--user-data-dir' || argument.startsWith('--user-data-dir='))) {
  // Preserve existing jobs, encrypted tokens and models across the Workfolio rename.
  app.setPath('userData', path.join(app.getPath('appData'), 'meeting-transcriber'));
}
let window: BrowserWindow | undefined;
let shuttingDown = false;
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
app.on('second-instance', () => { window?.show(); window?.focus(); });

app.whenReady().then(() => {
  if (!singleInstance) return;
  const store = new Storage(app.getPath('userData'));
  let settings = store.settings();
  const backend = new Backend(store.root, () => settings);
  const repository = new Repository(store.root);
  const vault = new Vault(store.root);
  const notifications=new WorkspaceNotifications(repository,message=>log(message));
  const providers = new ProviderService(repository, vault, () => {if(window&&!window.isDestroyed()){window.webContents.send('accounts:update');window.webContents.send('workspace:update');}void notifications.providerUpdate().catch(error=>log(error.message));}, message => log(message));
  const update = (value: unknown) => { if (window && !window.isDestroyed()) window.webContents.send('update', value); };
  let finalizer:RecordingFinalizer;
  const indexSeen=new Map<string,number>();
  const indexCompleted=(jobs:any[],notify=true)=>{if(!finalizer)return;for(const job of jobs){if(job.state==='Completed'&&job.cacheKey&&indexSeen.get(job.id)!==job.endedAt){indexSeen.set(job.id,job.endedAt);if(window&&notify)notifications.transcript(job.id,job.media.name);void finalizer.index(job).catch(error=>log('Transcript indexing: '+error.message));}}};
  const queue = new Queue(store, backend, () => settings, jobs => {update({jobs});indexCompleted(jobs);}, message => log(message));
  const workspace=new WorkspaceService(repository,providers,()=>window!,entity=>{if(window&&!window.isDestroyed())window.webContents.send('workspace:update',entity);});
  const selected = new Map<string, MediaFile>(queue.jobs.map(j => [j.media.path, j.media]));
  const directories = new Set<string>(queue.jobs.map(j => path.resolve(j.settings.outputDirectory)));
  if (settings.outputDirectory) directories.add(path.resolve(settings.outputDirectory));
  finalizer=new RecordingFinalizer(repository,backend,queue,()=>({...settings,device:live.gpuActive()?'cpu':settings.device}),()=>store.tokenConfigured(),(media,folder)=>{selected.set(media.path,media);directories.add(path.resolve(folder));},()=>{if(window&&!window.isDestroyed())window.webContents.send('workspace:update');});
  const live=new LiveService(store.root,repository,()=>settings.pythonPath, row=>{notifications.recording(row);if(window&&!window.isDestroyed()){window.webContents.send('live:update',{...row,segments:row.segments?.slice(-100)||[]});window.webContents.send('workspace:update','live_sessions');if(row.status==='stopped')window.webContents.send('workspace:update','recordings');}},(recording,diarize)=>{finalizer.validate(recording,diarize);return finalizer.run(recording,diarize).catch(error=>{if(diarize)notifications.diarizationFailed(recording.id,recording.title);throw error;});},()=>queue.jobs.some(job=>['Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(job.state)&&job.settings.device!=='cpu'),message=>log(message));
  let entries: LogEntry[] = [];
  const logDir = path.join(store.root, 'logs');
  fs.mkdirSync(logDir, {recursive: true});
  const logFile = path.join(logDir, 'diagnostics.jsonl');
  try { entries = fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-1500).map(line => JSON.parse(line)); } catch { /* first launch */ }
  function log(message: string, level: LogEntry['level'] = 'normal', jobId?: string) {
    const entry: LogEntry = {time: Date.now(), level, message: vault.redact(backend.redact(message)).slice(0, 30000), jobId};
    entries.push(entry); entries = entries.slice(-1500);
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, logFile + '.previous');
      fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
    } catch {entry.message+=' (Diagnostics file could not be written.)';}
    update({log: entry});
  }
  backend.on('event', (event: BackendEvent) => {
    if (event.type === 'debug') log(event.message || event.details || '', 'debug', event.jobId);
    else if (event.message) log(event.message, 'normal', event.jobId);
    if (event.details) log(event.details, 'debug', event.jobId);
  });
  backend.on('exit', (error: Error) => { if (!shuttingDown) log(error.message); });
  const idSchema = z.string().uuid();
  function handle(channel: string, callback: (...args: any[]) => any) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted IPC sender.');
      try { return await callback(...args); } catch (error) {
        const message = error instanceof z.ZodError ? error.issues.map(issue => issue.message).join('; ') : (error as Error).message;
        log(`${channel}: ${message}`);
        throw new Error(vault.redact(backend.redact(message)));
      }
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
    if (next.pythonPath !== settings.pythonPath && (queue.busy()||live.active())) throw new Error('Finish or cancel running jobs before changing the Python interpreter.');
    if (next.outputDirectory && !directories.has(path.resolve(next.outputDirectory))) throw new Error('Choose the output folder using the folder picker.');
    for (const executable of [next.pythonPath, next.ffmpegPath]) if (executable) {
      if (!path.isAbsolute(executable)) throw new Error('Custom executable paths must be absolute.');
      if (!fs.existsSync(executable) || !fs.statSync(executable).isFile()) throw new Error('The configured executable was not found.');
      if (process.platform === 'win32' && path.extname(executable).toLowerCase() !== '.exe') throw new Error('Choose an executable (.exe), not a command or script.');
    }
    const restart = next.pythonPath !== settings.pythonPath;
    settings = store.saveSettings(next); nativeTheme.themeSource = settings.theme;
    if (restart) backend.restart();
    void queue.pump(); return settings;
  }
  handle('live:sources',()=>live.sources());
  handle('live:sessions',()=>live.list());
  handle('live:start',input=>live.start(input));
  handle('live:action',(id,action,value)=>live.action(id,action,value));
  handle('live:video',(id,bytes)=>live.video(id,bytes));
  handle('live:display',source=>live.armDisplay(source));
  handle('live:recording',(id,action)=>live.recordingAction(id,action));
  handle('live:pairing',()=>live.pairing());
  handle('workspace:overview',(profileId,start,end)=>repository.request('overview',{profileId:profileId==null?undefined:idSchema.parse(profileId),start:z.string().datetime({offset:true}).parse(start),end:z.string().datetime({offset:true}).parse(end)}));
  handle('workspace:preferences',()=>workspace.preferences());
  handle('workspace:preferences-save',async value=>{await workspace.savePreferences(value);await notifications.reload();});
  handle('workspace:review-transcript',async value=>{const id=idSchema.parse(value),transcript=await repository.get('transcripts',id);if(!transcript)throw Error('Transcript not found.');if(transcript.jobId&&queue.jobs.some(job=>job.id===transcript.jobId))return transcript.jobId;const recording=transcript.recordingId?await repository.get('recordings',transcript.recordingId):null;let data:Transcript,cacheKey=transcript.cacheKey;
    if(cacheKey)data=await backend.request('transcript',{cacheKey});else{if(!recording)throw Error('Transcript source is unavailable.');data={file:recording.videoPath&&fs.existsSync(recording.videoPath)?recording.videoPath:recording.path,duration:transcript.duration,model:transcript.model,language:transcript.language,speakers:transcript.speakers,segments:transcript.segments,settings:{}};cacheKey=createHash('sha256').update(id+':live-review:'+Date.now()).digest('hex');await backend.request('saveTranscript',{cacheKey,transcript:data});}
    let media:MediaFile;try{media=await backend.request('probe',{path:data.file,settings});}catch{media={path:data.file,name:path.basename(data.file),size:0,duration:data.duration,mediaType:/\.(mp4|webm|mov|m4v)$/i.test(data.file)?'video':'audio',audioCodec:'unknown'};}const output=recording?path.dirname(recording.path):settings.outputDirectory||path.join(store.root,'exports');fs.mkdirSync(output,{recursive:true});selected.set(media.path,media);directories.add(path.resolve(output));const job:Job={id:transcript.jobId||randomUUID(),media,settings:{...settings,outputDirectory:output},state:'Completed',stage:'complete',progress:1,message:'Indexed transcript restored for review.',createdAt:Date.now(),endedAt:Date.now(),outputs:[],cacheKey};await repository.save('transcripts',{...transcript,jobId:job.id,cacheKey});queue.jobs.push(job);queue.save();return job.id;
  });
  handle('workspace:list', value => workspace.list(value));
  handle('workspace:get', (entity,id) => workspace.get(entity,id));
  handle('workspace:save', (entity,value) => workspace.save(entity,value));
  handle('workspace:remove', (entity,id) => workspace.remove(entity,id));
  handle('workspace:search', (query,profileId) => workspace.search(query,profileId));
  handle('workspace:url', url => workspace.openUrl(url));
  handle('workspace:mail-action', (id,action) => workspace.mailAction(id,action));
  handle('workspace:mail-send', input => workspace.sendMail(input));
  handle('workspace:attachments-select', () => workspace.selectAttachments());
  handle('workspace:attachment-download', id => workspace.downloadAttachment(id));
  handle('workspace:calendar-action', (action,event,response) => workspace.calendarAction(action,event,response));
  handle('accounts:configuration', () => providers.configuration());
  handle('accounts:configure', value => providers.saveConfiguration(value));
  handle('accounts:list', () => providers.accounts());
  handle('accounts:profiles', () => repository.list('profiles'));
  handle('accounts:connect', value => providers.connect(value));
  handle('accounts:settings', value => providers.settings(value));
  handle('accounts:action', (id, action) => providers.action(idSchema.parse(id), z.enum(['sync','pause','resume','remove']).parse(action)));
  handle('bootstrap', () => ({settings, jobs: queue.jobs, logs: entries, tokenConfigured: store.tokenConfigured(), storagePath: store.root}));
  handle('clipboard:write', value => { clipboard.writeText(z.string().max(32 * 1024 * 1024).parse(value)); });
  handle('files:select', async () => {
    const selection = await dialog.showOpenDialog(window!, {title: 'Select audio or video files', properties: ['openFile', 'multiSelections'], filters: [{name: 'All files supported by FFmpeg', extensions: ['*']}]});
    return selection.canceled ? [] : addFiles(selection.filePaths);
  });
  handle('files:add', addFiles);
  handle('directory:select', async () => {
    const selection = await dialog.showOpenDialog(window!, {title: 'Select output directory', properties: ['openDirectory', 'createDirectory']});
    if (selection.canceled) return null;
    directories.add(path.resolve(selection.filePaths[0])); return selection.filePaths[0];
  });
  handle('settings:save', applySettings);
  handle('settings:file', async value => {
    const action = z.enum(['import', 'export']).parse(value);
    if (action === 'export') {
      const result = await dialog.showSaveDialog(window!, {defaultPath: 'transcriber-settings.json', filters: [{name: 'Settings JSON', extensions: ['json']}]});
      if (result.filePath) fs.writeFileSync(result.filePath, JSON.stringify(settings, null, 2));
      return null;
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
    return applySettings(imported);
  });
  handle('token', async (value, token) => {
    const action = z.enum(['save', 'remove', 'test']).parse(value);
    if (action === 'save') store.saveToken(z.string().parse(token));
    if (action === 'remove') store.removeToken();
    if (action === 'test') return backend.request('testToken', {token: store.token(), model: settings.diarizationModel});
    return {configured: store.tokenConfigured(), message: action === 'save' ? 'Token saved securely.' : 'Token removed.'};
  });
  handle('system', () => backend.request('system', {settings}));
  handle('models', () => backend.request('models'));
  handle('models:delete', async name => {
    z.string().max(200).parse(name);
    if (queue.busy()||live.active()) throw new Error('Stop live sessions and finish file processing before clearing model caches.');
    const result = await dialog.showMessageBox(window!, {type: 'warning', buttons: ['Cancel', 'Delete model'], defaultId: 0, cancelId: 0, message: `Delete cached ${name}?`, detail: 'The model will be downloaded again when next used.'});
    return result.response === 1 ? backend.request('deleteModel', {name}) : false;
  });
  handle('cache:clear', async () => {
    if (queue.busy() || queue.jobs.some(j => j.state === 'Queued')) throw new Error('Finish or cancel queued jobs before clearing transcript caches.');
    const result = await dialog.showMessageBox(window!, {type: 'warning', buttons: ['Cancel', 'Clear cache'], defaultId: 0, cancelId: 0, message: 'Delete cached transcripts and intermediate results?', detail: 'Exported files remain available. Re-export and resume will require retranscription.'});
    return result.response === 1 ? backend.request('clearCache') : false;
  });
  handle('jobs:enqueue', (paths, config, profileId) => {
    const parsed = settingsSchema.parse(config);
    if(parsed.device!=='cpu'&&live.gpuActive())throw Error('Stop live GPU transcription or choose CPU for file processing.');
    if (!parsed.outputDirectory || !directories.has(path.resolve(parsed.outputDirectory))) throw new Error('Select an output directory.');
    const input = z.array(z.string()).min(1).max(200).parse(paths);
    const media = input.map(file => { const entry = selected.get(file); if (!entry) throw new Error('Add this media file before queueing.'); return entry; });
    if (parsed.diarize && !store.tokenConfigured()) throw new Error('Save your Hugging Face token in Settings before enabling speaker detection.');
    return queue.enqueue(media, parsed, profileId==null?undefined:idSchema.parse(profileId));
  });
  handle('jobs:action', (id, value, config) => {
    idSchema.parse(id); const action = z.enum(['cancel', 'retry', 'retryDiarization', 'export', 'remove']).parse(value);
    const parsed = config ? settingsSchema.parse(config) : undefined;
    if (parsed && (!parsed.outputDirectory || !directories.has(path.resolve(parsed.outputDirectory)))) throw new Error('Select an output directory.');
    return queue.action(id, action, parsed);
  });
  handle('jobs:clear', () => queue.clearCompleted());
  handle('transcript:get', id => { const job = queue.get(idSchema.parse(id)); if (!job.cacheKey) throw new Error('Transcript is not available yet.'); return backend.request('transcript', {cacheKey: job.cacheKey}); });
  handle('transcript:save', async (id, value) => {
    const job = queue.get(idSchema.parse(id)); const transcript = transcriptSchema.parse(value);
    if (queue.busy() && ['Preparing', 'Transcribing', 'Aligning', 'Diarizing', 'Exporting'].includes(job.state)) throw new Error('Wait for this job to finish before saving edits.');
    if (!job.cacheKey || transcript.file !== job.media.path) throw new Error('Transcript does not match the job.');
    await backend.request('saveTranscript', {cacheKey: job.cacheKey, transcript}); await finalizer.index(job,transcript); log('Transcript edits saved. Re-export to update generated files.', 'normal', job.id);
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
    if (action === 'clear') { entries = []; fs.writeFileSync(logFile, ''); update({logs: []}); }
    if (action === 'folder') await shell.openPath(logDir);
    const text = entries.filter(e => settings.debug || e.level === 'normal').map(e => `${new Date(e.time).toISOString()} [${e.level}] ${e.message}`).join('\n');
    if (action === 'copy') clipboard.writeText(text);
    if (action === 'save') { const result = await dialog.showSaveDialog(window!, {defaultPath: 'transcriber-diagnostics.txt'}); if (result.filePath) fs.writeFileSync(result.filePath, text); }
  });
  protocol.handle('media',request=>{const job=queue.jobs.find(j=>j.id===new URL(request.url).hostname);return job?mediaResponse(request,job.media.path):new Response('Not found',{status:404});});
  protocol.handle('recording',async request=>{const id=new URL(request.url).hostname;if(!idSchema.safeParse(id).success)return new Response('Not found',{status:404});const recording=await repository.get('recordings',id);if(!recording)return new Response('Not found',{status:404});const file=recording.videoPath&&fs.existsSync(recording.videoPath)?recording.videoPath:recording.path;return mediaResponse(request,file);});
  nativeTheme.themeSource = settings.theme;
  const createWindow = () => {
    window = new BrowserWindow({width: 1440, height: 960, minWidth: 1080, minHeight: 720, icon: app.isPackaged ? path.join(process.resourcesPath,'icon.ico') : path.join(app.getAppPath(),'resources','icon.ico'), backgroundColor: '#111519', title: 'Workfolio', autoHideMenuBar: true, webPreferences: {preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true}});
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((webContents,permission,callback)=>callback(webContents===window?.webContents&&(permission==='display-capture'||permission==='media')&&live.displayAuthorized()));
    window.webContents.session.setPermissionCheckHandler((webContents,permission)=>webContents===window?.webContents&&(permission==='media'||permission==='display-capture')&&live.displayAuthorized());
    live.installDisplay(window);
    if (!app.isPackaged && process.env.TRANSCRIBER_DEV === '1') void window.loadURL('http://127.0.0.1:5173');
    else void window.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
    window.on('closed', () => { window = undefined; });
  };
  createWindow();
  indexCompleted(queue.jobs,false);
  app.on('activate', () => { if (!window) createWindow(); });
  app.on('before-quit',event=>{
    if(shuttingDown)return;event.preventDefault();shuttingDown=true;queue.shutdown();notifications.close();
    void(async()=>{try{
      await live.close();
      const child=backend.stop();if(child)await new Promise<void>(resolve=>{const timer=setTimeout(()=>{if(process.platform==='win32'&&child.pid)spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false});else child.kill();resolve();},5000);child.once('exit',()=>{clearTimeout(timer);resolve();});});
      await Promise.race([providers.close(),new Promise(resolve=>setTimeout(resolve,5000))]);await repository.close();
    }catch(error){log('Shutdown: '+(error as Error).message);}finally{app.quit();}})();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
