import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import type {Job} from '../../../shared/schema';
import type {WorkspaceDatabase} from '../../infrastructure/database';

export const newTranscriptKey=()=>randomBytes(32).toString('hex');

export function mediaFingerprint(file:string):string|undefined{
 let fd:number|undefined;
 try{
  const stat=fs.statSync(file);if(!stat.isFile())return undefined;
  fd=fs.openSync(file,'r');const first=Buffer.alloc(65536),last=Buffer.alloc(65536);
  const a=fs.readSync(fd,first,0,first.length,0),b=fs.readSync(fd,last,0,last.length,Math.max(0,stat.size-last.length));
  return createHash('sha256').update(JSON.stringify([path.resolve(file),stat.size,stat.mtimeMs])).update(first.subarray(0,a)).update(last.subarray(0,b)).digest('hex');
 }catch{return undefined;}finally{if(fd!==undefined)fs.closeSync(fd);}
}

/** Fork legacy processing stages and final documents before jobs become editable. */
export function isolateTranscriptHistory(root:string,database:WorkspaceDatabase,jobs:Job[]):Job[]{
 const pending=jobs.filter(job=>job.cacheKey&&job.cacheOwnerId!==job.id);
 if(!pending.length)return jobs;
 const copies=new Map<string,{key:string;transcript:any;outputs:string[]}>();
 for(const job of pending){
  if(!/^[a-f0-9]{64}$/.test(job.cacheKey!))throw new Error('Invalid legacy transcript identity.');
  const key=newTranscriptKey(),source=path.join(root,'cache',job.cacheKey!),target=path.join(root,'cache',key);
  for(const directory of [path.join(root,'cache'),source])if(fs.existsSync(directory)&&fs.lstatSync(directory).isSymbolicLink())throw new Error('Cannot migrate linked transcript cache.');
  for(const name of ['metadata','transcription','aligned','diarization']){
   const file=path.join(source,name+'.json');if(!fs.existsSync(file))continue;
   if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw new Error('Cannot migrate linked transcript stage.');
   fs.mkdirSync(target,{recursive:true});fs.copyFileSync(file,path.join(target,name+'.json'),fs.constants.COPYFILE_EXCL);
  }
  const outputs=(job.outputs||[]).map(file=>{
   const same=(value:string)=>process.platform==='win32'?path.resolve(value).toLowerCase():path.resolve(value);
   if(!jobs.some(other=>other.id!==job.id&&other.outputs?.some(output=>same(output)===same(file)))||!fs.existsSync(file))return file;
   if(!path.isAbsolute(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw new Error('Cannot migrate linked transcript export.');
   let parent=path.dirname(file);while(path.dirname(parent)!==parent){if(fs.lstatSync(parent).isSymbolicLink())throw new Error('Cannot migrate export through a linked folder.');parent=path.dirname(parent);}
   const ext=path.extname(file),base=file.slice(0,-ext.length);let target:string,index=1;
   do{target=base+' ('+index+++')'+ext;}while(fs.existsSync(target));
   fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);return target;
  });
  const transcript=database.transcript(job.cacheKey!) as any;
  copies.set(job.id,{key,outputs,transcript:transcript?{...transcript,file:job.media.path}:undefined});
 }
 const next=jobs.map(job=>{const copy=copies.get(job.id);return copy?{...job,outputs:copy.outputs,cacheKey:copy.key,cacheOwnerId:job.id}:job;});
 database.transaction(()=>{
  for(const copy of copies.values())if(copy.transcript)database.putTranscript(copy.key,copy.transcript);
  database.replace('jobs',next);
 });
 return next;
}
