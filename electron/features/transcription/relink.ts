import {dialog,type BrowserWindow} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import type {MediaFile,Settings} from '../../../shared/schema';
import type {Backend} from '../../infrastructure/backend';
import type {WorkspaceDatabase} from '../../infrastructure/database';
import type {Queue} from './queue';

export function registerTranscriptRelink(handle:(channel:string,callback:(...args:any[])=>any)=>void,queue:Queue,database:WorkspaceDatabase,backend:Backend,settings:()=>Settings,window:()=>BrowserWindow,selected:Map<string,MediaFile>,checkExtraction:(id:string)=>void=()=>{}){
 handle('transcript:relink',async value=>{
  const id=z.string().uuid().parse(value);
  const idle=()=>{checkExtraction(id);const job=queue.get(id);if(!['Completed','Failed','Cancelled'].includes(job.state))throw new Error('Wait for this job to finish before changing its source.');if(!job.cacheKey||!database.transcript(job.cacheKey))throw new Error('No saved transcript is available.');return job;};
  const job=idle(),result=await dialog.showOpenDialog(window(),{title:'Locate original video/audio',defaultPath:job.media.path,properties:['openFile'],filters:[{name:'Video and audio',extensions:['mp4','webm','mkv','mov','m4v','avi','ogv','wav','mp3','m4a','aac','ogg','opus','flac']}]});
  if(result.canceled||!result.filePaths.length)return null;
  const file=result.filePaths[0];if(!path.isAbsolute(file)||!fs.statSync(file).isFile())throw new Error('Choose an existing media file.');
  const media:MediaFile=await backend.request('probe',{path:file,settings:settings()});
  const current=idle(),old=current.media.path;
  database.transaction(()=>{
   const transcript=database.transcript(current.cacheKey!) as Record<string,unknown>;
   database.putTranscript(current.cacheKey!,{...transcript,file:media.path});
   queue.relinkMedia(id,media);
  });
  if(!queue.jobs.some(other=>other.media.path===old))selected.delete(old);selected.set(media.path,media);
  return media;
 });
}
