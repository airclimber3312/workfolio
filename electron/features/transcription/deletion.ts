import fs from 'node:fs';
import path from 'node:path';
import {type Job} from '../../../shared/schema';
import type {WorkspaceDatabase} from '../../infrastructure/database';

import type {TranscriptDeletionOptions} from "../../../shared/workspace";
export type DeleteTranscriptOptions=TranscriptDeletionOptions;
const identity=(file:string)=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
function regular(file:string){
 if(!path.isAbsolute(file))throw new Error('Deletion requires an absolute path.');
 if(!fs.existsSync(file))return;
 if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw new Error('Refusing to delete a linked or non-regular file: '+file);
 let parent=path.dirname(file);
 while(path.dirname(parent)!==parent){if(fs.lstatSync(parent).isSymbolicLink())throw new Error('Refusing to delete through a linked folder: '+file);parent=path.dirname(parent);}
}
function safeCache(root:string,key:string){
 if(!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid transcript cache identity.');
 const folder=path.resolve(root,'cache',key),expected=path.resolve(root,'cache');
 if(path.dirname(folder)!==expected)throw new Error('Invalid cache folder.');
 if(fs.existsSync(expected)&&fs.lstatSync(expected).isSymbolicLink())throw new Error('Linked cache folder cannot be removed.');
 const inspect=(directory:string)=>{if(fs.lstatSync(directory).isSymbolicLink()||!fs.lstatSync(directory).isDirectory())throw new Error('Invalid cache directory.');for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const target=path.join(directory,entry.name);if(entry.isSymbolicLink())throw new Error('Linked cache content cannot be removed.');if(entry.isDirectory())inspect(target);else regular(target);}};
 if(fs.existsSync(folder))inspect(folder);
 return folder;
}

/** Preflight all exact registered paths before any irreversible file operation. */
export function planTranscriptDeletion(root:string,database:WorkspaceDatabase,job:Job,jobs:Job[],options:DeleteTranscriptOptions){
 const others=jobs.filter(other=>other.id!==job.id);
 const sharedCache=!!job.cacheKey&&others.some(other=>other.cacheKey===job.cacheKey);
 const referenced=(file:string)=>others.some(other=>[other.media.path,...(other.audioFiles??[]).map(audio=>audio.path),...other.outputs]
  .some(otherFile=>identity(otherFile)===identity(file)));
 const original=options.deleteMedia||(job.media.mediaType==='audio'?options.deleteAudio:options.deleteVideo);
 const files=[...(original?[job.media.path]:[]),...(options.deleteMedia||options.deleteAudio?(job.audioFiles??[]).map(audio=>audio.path):[])];
 const unique=[...new Map(files.filter(file=>!referenced(file)).map(file=>[identity(file),file])).values()];
 for(const file of unique){
  regular(file);
 }
 const cache=options.deleteTranscript&&job.cacheKey&&!sharedCache?safeCache(root,job.cacheKey):undefined;
 return {deletesMedia:unique.includes(job.media.path),files:unique,execute:()=>{
  for(const file of unique){regular(file);try{fs.unlinkSync(file);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  if(cache&&fs.existsSync(cache))fs.rmSync(cache,{recursive:true});
  if(cache&&job.cacheKey)database.deleteTranscript(job.cacheKey);
 }};
}
export function deleteTranscriptFiles(root:string,database:WorkspaceDatabase,job:Job,jobs:Job[],options:DeleteTranscriptOptions){planTranscriptDeletion(root,database,job,jobs,options).execute();}
export function retainTranscriptHistory(database:WorkspaceDatabase,job:Job,options:DeleteTranscriptOptions){return !options.deleteTranscript&&!!job.cacheKey&&!!database.transcript(job.cacheKey);}
