import { desktopCapturer, safeStorage, shell, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { atomicJSON } from './storage';
import type { Backend } from './backend';
import type { Settings } from '../shared/schema';
import { captureOptions, type Recording, type Note, type LiveResult } from '../shared/workspace';
import { registerCommunications } from './communications';
import { registerNotes } from './notes';
import {captureBridge} from './captureBridge';

type Handle=(channel:string,callback:(...args:any[])=>any)=>void;
export function registerWorkspace(handle:Handle,root:string,backend:Backend,settings:()=>Settings,window:()=>BrowserWindow|undefined,enqueue:(file:string)=>Promise<void>,streamingBackend:Backend,notesBackend:Backend) {
 const read=<T,>(name:string,fallback:T):T=>{try{return JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));}catch{return fallback;}};
 let recordings=read<Recording[]>('recordings.json',[]).map(r=>r.status==='recording'?{...r,status:'interrupted' as const,error:'Recording interrupted when the app closed. The captured media is retained.'}:r);
 let notes=read<Note[]>('notes.json',[]);
 const save=()=>atomicJSON(path.join(root,'recordings.json'),recordings);
 const saveNotes=()=>atomicJSON(path.join(root,'notes.json'),notes);
 const active=new Map<string,{fd:number;bytes:number;config:Settings;liveFailed:boolean}>();
 const finishing=new Set<string>();
 const id=z.string().uuid();
 const get=(value:unknown)=>{const r=recordings.find(r=>r.id===id.parse(value));if(!r)throw new Error('Recording not found.');return r;};
 let sources=new Map<string,Electron.DesktopCapturerSource>();
 const bridge=captureBridge(window);
 handle('capture:browser:open',(kind,audio)=>bridge.open(z.enum(['tab','window']).parse(kind),z.boolean().parse(audio)));
 handle('capture:browser:request',(sourceId,sessionId)=>bridge.request(z.string().max(100).parse(sourceId),id.parse(sessionId)));
 handle('capture:browser:answer',(sessionId,sdp)=>bridge.answer(id.parse(sessionId),z.string().max(200000).parse(sdp)));
 handle('capture:browser:release',sessionId=>bridge.release(id.parse(sessionId)));
 let chosen:{id:string;audio:boolean;expires:number}|undefined;
 handle('capture:sources',async()=>{
  const list=await desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:400,height:240},fetchWindowIcons:false});
  sources=new Map(list.map(s=>[s.id,s]));
  return [...list.filter(s=>s.name!=='Workfolio').map(s=>({id:s.id,name:s.name,thumbnail:s.thumbnail.toDataURL(),kind:s.id.startsWith('screen:')?'screen':'window'})),...bridge.sources()];
 });
 handle('capture:prepare',(sourceId,audio)=>{const source=z.string().max(200).parse(sourceId);if(!sources.has(source))throw new Error('Refresh the capture sources.');const systemAudio=z.boolean().parse(audio);if(systemAudio&&!source.startsWith('screen:'))throw new Error('Window-only audio requires the browser window picker. Desktop audio cannot be used for a window.');chosen={id:source,audio:systemAudio,expires:Date.now()+30000};});
 const attach=()=>{
  const w=window();if(!w)return;
  w.webContents.session.setDisplayMediaRequestHandler((request,callback)=>{
   const selection=chosen;chosen=undefined;
   const source=selection&&selection.expires>Date.now()?sources.get(selection.id):undefined;
   if(request.frame!==w.webContents.mainFrame||!source){callback({});return;}
   callback({video:source,...(selection?.audio?{audio:'loopback' as const}:{})});
  });
  w.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>{
   callback(contents===w.webContents&&details.isMainFrame&&(permission==='media'||permission==='display-capture'));
  });
  w.webContents.session.setPermissionCheckHandler((contents,permission)=>contents===w.webContents&&(permission==='media'||permission==='display-capture'));
 };
 handle('recordings',()=>recordings);
 handle('recording:delete',value=>{const r=get(value);if(active.has(r.id)||finishing.has(r.id))throw new Error('Stop recording and wait for saving and AI notes to finish before removing it.');recordings=recordings.filter(item=>item.id!==r.id);notes=notes.map(note=>{if(note.recordingId!==r.id)return note;const {recordingId,...detached}=note;return detached;});save();saveNotes();});
 handle('recording:rename',(value,name)=>{const r=get(value);r.name=z.string().trim().min(1).max(160).parse(name);r.options.name=r.name;for(const note of notes)if(note.recordingId===r.id)note.title=r.name;save();saveNotes();return r;});
 handle('recording:begin',async(value)=>{
  if(active.size>=8)throw new Error('Up to eight recordings can run at once.');
  const options=captureOptions.parse(value),config={...settings()},recordingId=randomUUID();
  if(options.sourceId?.startsWith('browser:')){const source=bridge.source(options.sourceId);if(!source)throw new Error('Share this source in the browser picker again.');if(options.systemAudio&&source.audioScope!==source.kind)throw new Error('Share this source with audio enabled in the browser picker.');}
  else if(options.systemAudio&&options.sourceId&&!options.sourceId.startsWith('screen:'))throw new Error('Choose the browser window picker for window-only audio.');
  const directory=config.recordingDirectory;if(!directory)throw new Error('Choose a recording folder in Settings.');
  fs.mkdirSync(directory,{recursive:true});
  const live=options.transcribe?await streamingBackend.request('liveStart',{sessionId:recordingId,settings:config}):undefined;
  const name=options.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,100)||'Recording';
  const file=path.join(directory,`${name}-${recordingId}.webm`);
  try{
   const fd=fs.openSync(file,'wx');
   const r:Recording={id:recordingId,name:options.name,path:file,createdAt:Date.now(),status:'recording',options,segments:[],notes:'',liveProvider:live?.provider,warning:live?.warning||undefined};
   active.set(recordingId,{fd,bytes:0,config,liveFailed:false});recordings.unshift(r);save();return r;
  }catch(error){if(options.transcribe)void streamingBackend.request('liveAbort',{sessionId:recordingId});throw error;}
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
   r.segments.push(...result.segments);if(result.segments.length)save();return result;
  }catch(error){session.liveFailed=true;r.error='Streaming stopped: '+(error as Error).message;save();throw error;}
 });
 handle('recording:halt',async(value,reason)=>{const r=get(value),session=active.get(r.id);if(!session)return;session.liveFailed=true;r.error=z.string().max(2000).parse(reason);save();await streamingBackend.request('liveAbort',{sessionId:r.id});});
 handle('recording:finish',async(value)=>{
  const r=get(value),session=active.get(r.id);if(!session)return r;
  finishing.add(r.id);try{
  fs.fsyncSync(session.fd);fs.closeSync(session.fd);active.delete(r.id);
  r.status='completed';r.endedAt=Date.now();save();
  if(r.options.transcribe){try{
   if(session.liveFailed)await streamingBackend.request('liveAbort',{sessionId:r.id});
   else {const result:LiveResult=await streamingBackend.request('liveFinish',{sessionId:r.id});r.segments.push(...result.segments);}
  }catch(error){r.error=(error as Error).message;}}
  fs.writeFileSync(r.path.replace(/\.webm$/,'.transcript.txt'),r.segments.map(s=>`(${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}) ${s.text}`).join(' '),'utf8');
  save(); // Finalized transcript survives closing during a first-use AI model download.
  if(r.options.notes){try{
   const generated=await notesBackend.request('makeNotes',{text:r.segments.map(s=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}] ${s.text}`).join('\n'),action:'summary',model:session.config.notesModel,device:session.config.notesDevice});r.notes=generated.text;
   notes.unshift({id:randomUUID(),title:r.name,body:r.notes,updatedAt:Date.now(),recordingId:r.id});saveNotes();
  }catch(error){r.error='Media saved. AI notes failed: '+(error as Error).message;}}
  save();return r;}finally{finishing.delete(r.id);}
 });
 handle('recording:open',async(value)=>{const r=get(value);const error=await shell.openPath(r.path);if(error)throw new Error(error);});
 handle('recording:transcribe',async(value)=>{const r=get(value);if(r.status==='recording')throw new Error('Stop recording before file transcription.');await enqueue(r.path);});
 registerNotes(handle,root,notesBackend,window,()=>notes,value=>{notes=value;saveNotes();},()=>recordings,backend);
 const communications=registerCommunications(handle,root,backend,window);
 return {attach,addTranscriptNote:(jobId:string,title:string,body:string)=>{const note:Note={id:randomUUID(),title,body,transcriptJobId:jobId,updatedAt:Date.now()};notes.unshift(note);saveNotes();return note;},activeCount:()=>active.size,shutdown:()=>{void communications.shutdown();bridge.shutdown();for(const s of active.values()){try{fs.fsyncSync(s.fd);fs.closeSync(s.fd);}catch{}}active.clear();for(const r of recordings)if(r.status==='recording')r.status='interrupted';save();}};
}
