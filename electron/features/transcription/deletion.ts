import fs from 'node:fs';
import path from 'node:path';
import {formats,type Job} from '../../../shared/schema';
import type {WorkspaceDatabase} from '../../infrastructure/database';

export interface DeleteTranscriptOptions {deleteMedia:boolean;deleteTranscript:boolean}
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
 if(options.deleteTranscript&&job.cacheKey&&others.some(other=>other.cacheKey===job.cacheKey||(identity(other.media.path)===identity(job.media.path)&&['Queued','Preparing','Transcribing','Aligning','Diarizing','Exporting'].includes(other.state))))throw new Error('Another job uses this transcript cache. Delete history only, or keep transcript data.');
 const files:string[]=[];
 if(options.deleteMedia)files.push(job.media.path);
 if(options.deleteTranscript)for(const file of job.outputs){
  if(!formats.includes(path.extname(file).slice(1) as typeof formats[number])||identity(file)===identity(job.media.path))throw new Error('Invalid registered transcript output.');
  files.push(file);
 }
 const unique=[...new Set(files)];
 for(const file of unique){
  if(others.some(other=>identity(other.media.path)===identity(file)||other.outputs.some(output=>identity(output)===identity(file))))throw new Error('Another job references this file. Delete history only, or keep shared files.');
  regular(file);
 }
 const cache=options.deleteTranscript&&job.cacheKey?safeCache(root,job.cacheKey):undefined;
 return ()=>{
  for(const file of unique){regular(file);try{fs.unlinkSync(file);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  if(cache&&fs.existsSync(cache))fs.rmSync(cache,{recursive:true});
  if(options.deleteTranscript&&job.cacheKey)database.deleteTranscript(job.cacheKey);
 };
}
export function deleteTranscriptFiles(root:string,database:WorkspaceDatabase,job:Job,jobs:Job[],options:DeleteTranscriptOptions){planTranscriptDeletion(root,database,job,jobs,options)();}
export function retainTranscriptHistory(database:WorkspaceDatabase,job:Job,options:DeleteTranscriptOptions){return !options.deleteTranscript&&!!job.cacheKey&&!!database.transcript(job.cacheKey);}
