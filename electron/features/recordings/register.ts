import {noteTitleInstruction,parseGeneratedNote} from '../../../shared/generatedNote';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {tagsSchema} from '../../../shared/tags';
import type {WorkspaceDatabase} from '../../infrastructure/database';
import type { Backend } from '../../infrastructure/backend';
import type { Settings } from '../../../shared/schema';
import { captureOptions, type Recording, type Note, type LiveResult } from '../../../shared/workspace';
import { registerNotes } from '../notes/register';
import {registerCapture} from '../capture/register';
import {convertRecording} from './format';
import {recordingFiles,recordingMediaPath,recordingTranscriptPath,renameRecordingFiles} from './files';
import {exportLiveCaption} from './transcript';

const mediaIdentity=(file:string)=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
type Handle=(channel:string,callback:(...args:any[])=>any)=>void;
export function registerWorkspace(handle:Handle,root:string,database:WorkspaceDatabase,backend:Backend,settings:()=>Settings,window:()=>BrowserWindow|undefined,enqueue:(recording:Recording,saveNote:boolean,notePreset?:string)=>Promise<void>,streamingBackend:Backend,notesBackend:Backend,lifecycle:{beforeMediaDelete?:(file:string)=>void;mediaDeleted?:(file:string)=>void;beforeRecording?:()=>void;beforeRename:(file:string)=>void;renamed:(oldPath:string,newPath:string)=>void;recordingSaved?:()=>void;noteFinished?:(notice:string,failed:boolean)=>void}={beforeRename:()=>{},renamed:()=>{}}) {
 let recordings=database.list<Recording>('recordings').map(r=>{if(r.options.sourceAudio===undefined)r.options={...r.options,sourceAudio:r.options.sourceId?.startsWith('browser:')?r.options.systemAudio:false,systemAudio:r.options.sourceId?.startsWith('browser:')?false:r.options.systemAudio};return r;}).map(r=>r.status==='recording'?{...r,endedAt:r.pausedAt??r.endedAt,pausedAt:undefined,status:'interrupted' as const,error:'Recording interrupted when the app closed. The captured media is retained.'}:r);
 let notes=database.list<Note>('notes');
 const save=()=>database.replace('recordings',recordings);
 const saveNotes=()=>database.replace('notes',notes);
 const active=new Map<string,{fd:number;bytes:number;config:Settings;liveFailed:boolean}>();
 let captureGeneration=0;
 const finishing=new Set<string>();
 const pendingNotes=new Set<string>();
 let closing=false;
 const conversions=new Map<string,AbortController>();
 const id=z.string().uuid();
 const get=(value:unknown)=>{const r=recordings.find(r=>r.id===id.parse(value));if(!r)throw new Error('Recording not found.');return r;};
 const {attach,bridge}=registerCapture(handle,window);
 const present=(recording:Recording)=>({...recording,notesPending:pendingNotes.has(recording.id)});
 handle('recordings',()=>recordings.map(present));
 const deleteRecordings=(values:unknown,value:unknown)=>{
  const ids=[...new Set(z.array(id).min(1).max(1000).parse(values))],options=z.object({deleteMedia:z.boolean(),deleteTranscript:z.boolean()}).strict().parse(value),selected=ids.map(get);
  if(selected.some(r=>active.has(r.id)||finishing.has(r.id)))throw new Error('Stop selected recordings and wait for saving before deleting.');
  if(!options.deleteMedia&&!options.deleteTranscript)return;
  const paths=selected.map(r=>{
   if(options.deleteMedia)lifecycle.beforeMediaDelete?.(r.path);
   const files=options.deleteMedia?recordingFiles(r,'media'):[];
   for(const file of files){
    if(!path.isAbsolute(file)||recordings.some(other=>!ids.includes(other.id)&&(mediaIdentity(other.path)===mediaIdentity(file)||other.liveExports?.some(output=>mediaIdentity(output)===mediaIdentity(file)))))throw new Error('Another recording references this file.');
    if(fs.existsSync(file)&&(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()))throw new Error('Refusing to delete a linked or non-regular recording export.');
    if(fs.existsSync(path.dirname(file))&&fs.realpathSync(path.dirname(file)).toLowerCase()!==path.resolve(path.dirname(file)).toLowerCase())throw new Error('Refusing deletion through a linked recording folder.');
   }
   return files;
  });
  for(let index=0;index<selected.length;index++){
    for(const file of paths[index])try{fs.unlinkSync(file);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    const r=selected[index];if(options.deleteMedia){r.mediaDeleted=true;lifecycle.mediaDeleted?.(r.path);}
    if(options.deleteTranscript){recordings=recordings.filter(item=>item.id!==r.id);notes=notes.map(note=>{if(note.recordingId!==r.id)return note;const {recordingId,...detached}=note;return detached;});}
    save();saveNotes();
  }
 };
 handle('recording:delete',value=>deleteRecordings([value],{deleteMedia:false,deleteTranscript:!get(value).segments.length}));
 handle('recordings:delete',deleteRecordings);
 handle('recording:export',async(value,type)=>{
  const r=get(value),format=z.enum(['txt','srt','json']).parse(type);
  if(active.has(r.id)||finishing.has(r.id))throw new Error('Stop recording and wait for saving before exporting.');
  if(!r.segments.length)throw new Error('No live transcript is available.');
  const result=await dialog.showSaveDialog(window()!,{title:'Export live transcript',defaultPath:path.join(path.dirname(r.path),path.basename(r.path,path.extname(r.path))+'.transcript.'+format),filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(result.canceled||!result.filePath)return null;
  if(path.extname(result.filePath).toLowerCase()!=='.'+format)throw new Error('Choose a file with the selected transcript extension.');
  if(recordings.some(other=>mediaIdentity(other.path)===mediaIdentity(result.filePath!)))throw new Error('Cannot overwrite recorded media.');
  fs.writeFileSync(result.filePath,exportLiveCaption(r.segments,format),'utf8');r.liveExports=[...new Set([...(r.liveExports||[]),result.filePath])];save();return result.filePath;
 });
 handle('recording:folder',async value=>{const folder=value===undefined?settings().recordingDirectory:path.dirname(get(value).path);if(!folder)throw new Error('Choose a recording folder in Settings.');fs.mkdirSync(folder,{recursive:true});const error=await shell.openPath(folder);if(error)throw new Error(error);});
 const renameFiles=(r:Recording,name:string)=>{const oldPath=r.path;lifecycle.beforeRename(oldPath);r.path=renameRecordingFiles(r,name);r.managedPath=r.path;r.renamePending=false;if(r.error?.startsWith('Media saved. Filename update failed:')||r.error?.startsWith('Filename update failed:'))r.error=undefined;if(r.path!==oldPath)lifecycle.renamed(oldPath,r.path);};
 for(const r of recordings)if(r.renamePending&&r.status!=='recording'){try{renameFiles(r,r.name);}catch(error){r.error='Filename update failed: '+(error as Error).message;}save();}
 handle('recording:tags',(value,tags)=>{const r=get(value);r.tags=tagsSchema.parse(tags);save();return r.tags;});
 handle('recording:rename',(value,name)=>{
  const r=get(value),next=z.string().trim().min(1).max(160).parse(name);
  if(finishing.has(r.id))throw new Error('Wait for the recording to finish saving before renaming.');
  if(active.has(r.id))r.renamePending=r.renamePending||next!==r.name||!r.managedPath;
  else if(!r.mediaDeleted)renameFiles(r,next);
  for(const note of notes)if(note.recordingId===r.id&&note.title===r.name)note.title=next;
  r.name=next;r.options.name=next;save();saveNotes();return r;
 });
 handle('recording:begin',async(value)=>{
  lifecycle.beforeRecording?.();
  if(active.size>=8)throw new Error('Up to eight recordings can run at once.');
  const generation=captureGeneration;
  const {notesPrompt,notePreset,...parsed}=captureOptions.parse(value),config={...settings()};
  config.recordingNotesPrompt=notesPrompt??config.recordingNotesPrompt;
  config.recordingNotePreset=notePreset??config.recordingNotePreset;
  const options={...parsed,...(!config.recordingLiveCaptions?{transcribe:false,notes:false}:{}),format:parsed.format||(parsed.screen?config.recordingVideoFormat:config.recordingAudioFormat)},recordingId=randomUUID();
  if(options.sourceId?.startsWith('browser:')){const source=bridge.source(options.sourceId);if(!source)throw new Error('Share this source in the browser picker again.');if(options.sourceAudio&&source.audioScope!==source.kind)throw new Error('Share this source with audio enabled in the browser picker.');}
  else if(options.sourceId&&!/^(screen|window):/.test(options.sourceId))throw new Error('Choose a screen or window in recording setup.');
  if(options.sourceAudio&&!options.sourceId?.startsWith('browser:'))throw new Error('Choose a shared tab/window for source audio.');
  const directory=config.recordingDirectory;if(!directory)throw new Error('Choose a recording folder in Settings.');
  fs.mkdirSync(directory,{recursive:true});
  const live=options.transcribe?await streamingBackend.request('liveStart',{sessionId:recordingId,settings:config}):undefined;
  if(generation!==captureGeneration||closing){
   if(options.transcribe)void streamingBackend.request('liveAbort',{sessionId:recordingId}).catch(()=>{});
   throw new Error('Recording setup was interrupted.');
  }
  const base=recordingMediaPath(directory,options.name,recordingId);let file=base,number=2;
  while(fs.existsSync(file)||fs.existsSync(recordingTranscriptPath(file)))file=base.replace(/\.webm$/,` (${number++}).webm`);
  try{
   const fd=fs.openSync(file,'wx');
   const r:Recording={id:recordingId,name:options.name,path:file,managedPath:file,createdAt:Date.now(),status:'recording',options,segments:[],notes:'',liveProvider:live?.provider,warning:live?.warning||undefined};
   active.set(recordingId,{fd,bytes:0,config,liveFailed:false});recordings.unshift(r);save();return r;
  }catch(error){if(options.transcribe)void streamingBackend.request('liveAbort',{sessionId:recordingId}).catch(()=>{});throw error;}
 });
 handle('recording:paused',(value,paused)=>{
  const r=get(value);if(!active.has(r.id)||finishing.has(r.id))throw new Error('Recording is no longer active.');
  const next=z.boolean().parse(paused),now=Date.now();
  if(next&&r.pausedAt===undefined)r.pausedAt=now;
  else if(!next&&r.pausedAt!==undefined){r.pausedDuration=(r.pausedDuration||0)+now-r.pausedAt;r.pausedAt=undefined;}
  save();return r;
 });
 handle('recording:append',(value,bytes)=>{
  const r=get(value),session=active.get(r.id);if(!session)throw new Error('Recording has stopped.');
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>16*1024*1024)throw new Error('Invalid recording chunk.');
  const buffer=Buffer.from(bytes);let written=0;while(written<buffer.length)written+=fs.writeSync(session.fd,buffer,written,buffer.length-written);
  session.bytes+=buffer.length;
 });
 handle('recording:live',async(value,samples)=>{
  const r=get(value),session=active.get(r.id);if(!session||!r.options.transcribe||session.liveFailed)throw new Error('Live transcription is not active.');
  if(!(samples instanceof Float32Array)||samples.length>32000||!samples.length)throw new Error('Invalid PCM frame.');
  try{
   const result:LiveResult=await streamingBackend.request('liveFeed',{sessionId:r.id,audio:Buffer.from(samples.buffer,samples.byteOffset,samples.byteLength).toString('base64')});
   if(!active.has(r.id))return result;
   r.segments.push(...result.segments);if(result.segments.length)save();return result;
  }catch(error){if(active.has(r.id)){session.liveFailed=true;r.error='Streaming stopped: '+(error as Error).message;save();}throw error;}
 });
 handle('recording:halt',async(value,reason)=>{const r=get(value),session=active.get(r.id);if(!session)return;session.liveFailed=true;r.error=z.string().max(2000).parse(reason);save();await streamingBackend.request('liveAbort',{sessionId:r.id});});
 async function generateRecordingNote(r:Recording,config:Settings){
  pendingNotes.add(r.id);
  let notice="",failed=false;
  try{
   const preset=config.notePrompts.find(prompt=>prompt.id===config.recordingNotePreset);
   const generated=await notesBackend.request('makeNotes',{text:r.segments.map(s=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}]`+' '+s.text).join('\n'),action:preset?'custom':'summary',instruction:[preset?.instruction,config.recordingNotesPrompt,noteTitleInstruction].filter(Boolean).join('\n\n'),model:config.notesModel,device:config.notesDevice});
   if(closing||!recordings.includes(r))return;
   const note=parseGeneratedNote(generated.text,r.name);
   const next:Note[]=[{id:randomUUID(),...note,markdown:note.body,tags:[...(r.tags??[])],updatedAt:Date.now(),recordingId:r.id},...notes];
   database.transaction(()=>{
    database.replace('notes',next);
    database.replace('recordings',recordings.map(item=>item===r?{...r,notes:note.body}:item));
   });
   notes=next;
   r.notes=note.body;
   notice='AI note saved for '+r.name+'.';
  }catch(error){
   if(closing||!recordings.includes(r))return;
   failed=true;
   notice='Media saved. AI notes failed: '+(error as Error).message;
   r.error=[r.error,notice].filter(Boolean).join(' ');
   try{save();}catch{/* The saved recording is still available. */}
  }finally{
   pendingNotes.delete(r.id);
   if(notice)lifecycle.noteFinished?.(notice,failed);
  }
 }
 handle('recording:finish',async(value)=>{
  const r=get(value),session=active.get(r.id);if(!session)return present(r);
  finishing.add(r.id);try{
  fs.fsyncSync(session.fd);fs.closeSync(session.fd);active.delete(r.id);
  r.status='completed';r.endedAt=Date.now();if(r.pausedAt!==undefined){r.pausedDuration=(r.pausedDuration||0)+r.endedAt-r.pausedAt;r.pausedAt=undefined;}
  if(r.renamePending)try{renameFiles(r,r.name);}catch(error){r.error='Media saved. Filename update failed: '+(error as Error).message;}
  save();
  if(r.options.transcribe){try{
   if(session.liveFailed)await streamingBackend.request('liveAbort',{sessionId:r.id});
   else {const result:LiveResult=await streamingBackend.request('liveFinish',{sessionId:r.id});r.segments.push(...result.segments);}
  }catch(error){r.error=(error as Error).message;}}
  save(); // Finalized transcript survives closing during conversion or a first-use AI download.
  if(r.options.format&&r.options.format!=='webm'){
   const controller=new AbortController();conversions.set(r.id,controller);
   try{
    const bundled=path.join(app.isPackaged?process.resourcesPath:path.join(app.getAppPath(),'resources'),'ffmpeg','ffmpeg.exe');
    const executable=session.config.ffmpegPath||(fs.existsSync(bundled)?bundled:'ffmpeg');
    const oldPath=r.path;lifecycle.beforeRename(oldPath);
    const converted=await convertRecording(oldPath,r.options.screen,r.options.format,executable,controller.signal);
    r.path=converted;r.managedPath=converted;save();lifecycle.renamed(oldPath,converted);
    try{fs.unlinkSync(oldPath);}catch{r.warning='The converted recording is saved. The original WebM could not be removed and remains in the recording folder.';}
   }catch(error){r.error=[r.error,'Could not save '+r.options.format.toUpperCase()+'. The original WebM is retained: '+(error as Error).message].filter(Boolean).join(' ');}
   finally{conversions.delete(r.id);save();}
  }
  if(r.options.notes)void generateRecordingNote(r,session.config);
  lifecycle.recordingSaved?.();
  return present(r);}finally{finishing.delete(r.id);}
 });
 handle('recording:open',async(value)=>{const r=get(value);const error=await shell.openPath(r.path);if(error)throw new Error(error);});
 handle('recording:transcribe',async(value,saveNote,notePreset)=>{
  const r=get(value);
  if(r.status==='recording'||finishing.has(r.id))throw new Error('Stop recording and wait for saving before file transcription.');
  await enqueue(r,z.boolean().default(false).parse(saveNote),z.string().uuid().or(z.literal('')).optional().parse(notePreset));
 });
 const noteRepository=registerNotes(handle,root,database,notesBackend,window,()=>notes,value=>{notes=value;saveNotes();},()=>recordings);
 function recoverInterruptedRecordings(){
  captureGeneration++;
  if(!active.size)return 0;
  const now=Date.now(),count=active.size;
  for(const [id,session] of active){
   const recording=get(id);
   active.delete(id);
   recording.status='interrupted';
   recording.endedAt=recording.pausedAt??now;
   recording.pausedAt=undefined;
   recording.error=session.bytes
    ?'Recording interrupted when the Workfolio window closed unexpectedly. Captured media is retained.'
    :'Recording interrupted before any media was saved.';
   try{fs.fsyncSync(session.fd);}catch(error){recording.error+=' File sync failed: '+(error as Error).message;}
   try{fs.closeSync(session.fd);}catch(error){recording.error+=' File close failed: '+(error as Error).message;}
   if(recording.options.transcribe)void streamingBackend.request('liveAbort',{sessionId:id}).catch(()=>{});
   if(recording.options.sourceId?.startsWith('browser:'))bridge.release(id);
  }
  save();
  return count;
 }
 return {relocateMedia:(old:string,target:string,name:string)=>{for(const r of recordings)if(mediaIdentity(r.path)===mediaIdentity(old)){r.path=target;if(r.managedPath===old)r.managedPath=target;for(const note of notes)if(note.recordingId===r.id&&note.title===r.name)note.title=name;r.name=name;r.options.name=name;}save();saveNotes();},reload:()=>{recordings=database.list<Recording>('recordings');notes=database.list<Note>('notes');noteRepository.reload();},attach,assertMediaRemovable:(file:string)=>{if(recordings.some(r=>mediaIdentity(r.path)===mediaIdentity(file)&&(active.has(r.id)||finishing.has(r.id))))throw new Error('Stop this recording and wait for saving before deleting media.');},detachTranscript:(jobId:string)=>{notes=notes.map(note=>{if(note.transcriptJobId!==jobId)return note;const {transcriptJobId,...value}=note;return value;});saveNotes();},forgetMedia:(file:string)=>{const removed=new Set(recordings.filter(r=>mediaIdentity(r.path)===mediaIdentity(file)&&!r.segments.length).map(r=>r.id));for(const r of recordings)if(mediaIdentity(r.path)===mediaIdentity(file)){r.mediaDeleted=true;r.renamePending=false;}recordings=recordings.filter(r=>!removed.has(r.id));notes=notes.map(note=>{if(!note.recordingId||!removed.has(note.recordingId))return note;const {recordingId,...value}=note;return value;});save();saveNotes();},hasNote:(noteId:string)=>notes.some(note=>note.id===noteId),
 recoverInterruptedRecordings,
 findRecording:(recordingId:string|undefined,file:string)=>recordings.find(r=>recordingId?r.id===recordingId:mediaIdentity(r.path)===mediaIdentity(file)),
 addTranscriptNote:(jobId:string,title:string,body:string,tags?:string[],noteId:string=randomUUID(),recordingId?:string)=>{
  const note:Note={id:noteId,title,body,markdown:body,tags:[...(tags??[])],transcriptJobId:jobId,recordingId,updatedAt:Date.now()};
  const next=[note,...notes];database.replace('notes',next);notes=next;return note;
 },activeCount:()=>active.size+finishing.size+pendingNotes.size,shutdown:()=>{closing=true;for(const controller of conversions.values())controller.abort();bridge.shutdown();for(const s of active.values()){try{fs.fsyncSync(s.fd);fs.closeSync(s.fd);}catch{}}active.clear();for(const r of recordings)if(r.status==='recording'){r.status='interrupted';r.endedAt=r.pausedAt??Date.now();r.pausedAt=undefined;}save();}};
}
