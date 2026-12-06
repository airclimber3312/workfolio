import {noteTitleInstruction} from '../../../shared/generatedNote';
import {tagsSchema} from '../../../shared/tags';
import {dialog,protocol,shell,type BrowserWindow} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {z} from 'zod';
import {noteModelSchema} from '../../../shared/noteModels';
import {CloudNotes} from './cloud';
import {CareerRepository} from '../career/repository';
import {availableNoteSources} from './sources';
import type {WorkspaceDatabase} from '../../infrastructure/database';
import type {Backend} from '../../infrastructure/backend';
import type {Note,NoteAsset,Recording} from '../../../shared/workspace';
type Asset=NoteAsset&{noteId:string;file:string;mime:string};
export function registerNotes(handle:(channel:string,callback:(...args:any[])=>any)=>void,root:string,database:WorkspaceDatabase,backend:Backend,window:()=>BrowserWindow|undefined,getNotes:()=>Note[],setNotes:(notes:Note[])=>void,getRecordings:()=>Recording[]){
 const directory=path.join(root,'note-assets');
 const cloud=new CloudNotes(new CareerRepository(database));
 handle('notes:providers',()=>cloud.status());
 handle('notes:providerSave',value=>cloud.save(value));
 handle('notes:providerBalance',provider=>cloud.balance(provider));
 handle('notes:providerModels',value=>cloud.models(value));
 let assets=database.list<Asset>('assets');
 const uuid=z.string().uuid();
 const publicAsset=({id,name,kind,url}:Asset):NoteAsset=>({id,name,kind,url});
 const types:Record<string,[NoteAsset['kind'],string]>={'.png':['image','image/png'],'.jpg':['image','image/jpeg'],'.jpeg':['image','image/jpeg'],'.webp':['image','image/webp'],'.gif':['image','image/gif'],'.wav':['audio','audio/wav'],'.mp3':['audio','audio/mpeg'],'.m4a':['audio','audio/mp4'],'.ogg':['audio','audio/ogg'],'.webm':['audio','audio/webm'],'.flac':['audio','audio/flac']};
 const assetSchema=z.object({id:uuid,name:z.string().max(300),kind:z.enum(['image','audio']),url:z.string().max(200)});
 const schema=z.object({id:uuid,title:z.string().max(200),body:z.string().max(1000000),tags:tagsSchema.optional(),html:z.string().max(2000000).optional(),markdown:z.string().max(1000000).optional(),assets:z.array(assetSchema).max(100).optional(),updatedAt:z.number(),recordingId:uuid.optional(),transcriptJobId:uuid.optional()});
 handle('notes',getNotes);
 handle('notes:sources',()=>availableNoteSources(getRecordings(),database.list('jobs'),key=>database.transcript(key)));
 handle('notes:modelStatus',value=>backend.request('noteModelStatus',{model:noteModelSchema.parse(value)}));
 handle('notes:modelPrepare',value=>backend.request('noteModelPrepare',{model:noteModelSchema.parse(value)}));
 handle('note:save',(value,inheritSourceTags)=>{
  const parsed=schema.parse(value);
  const recording=parsed.recordingId?getRecordings().find(item=>item.id===parsed.recordingId):undefined;
  if(parsed.recordingId&&!recording)throw new Error('Recording not found.');
  let tags=parsed.tags;
  if(inheritSourceTags===true){
   if(recording)tags=[...(recording.tags??[])];
   else if(parsed.transcriptJobId)tags=database.connection.prepare('SELECT tag FROM jobs_tags WHERE owner_id=? ORDER BY position')
    .all(parsed.transcriptJobId).map(row=>String(row.tag));
  }
  const selected=(parsed.assets||[]).map(a=>{const stored=assets.find(s=>s.id===a.id&&s.noteId===parsed.id);if(!stored)throw new Error('Attachment does not belong to this note.');return publicAsset(stored);});
  const note={...parsed,tags,assets:selected,updatedAt:Date.now()};setNotes([note,...getNotes().filter(n=>n.id!==note.id)]);return note;
 });
 const removeNotes=(ids:Set<string>)=>{
  const owned=assets.filter(a=>ids.has(a.noteId));
  for(const asset of owned){const file=path.resolve(directory,asset.file);if(path.dirname(file)!==path.resolve(directory)||path.basename(file)!==asset.id+path.extname(file))throw new Error('Invalid attachment path.');if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw new Error('Attachment is a symbolic link.');}
  for(const asset of owned){try{fs.unlinkSync(path.join(directory,asset.file));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  assets=assets.filter(a=>!ids.has(a.noteId));database.transaction(()=>{database.replace('assets',assets);setNotes(getNotes().filter(n=>!ids.has(n.id)));});
 };
 handle('note:delete',value=>removeNotes(new Set([uuid.parse(value)])));
 handle('notes:delete',value=>removeNotes(new Set(z.array(uuid).min(1).max(5000).parse(value))));
 handle('notes:deleteAll',()=>removeNotes(new Set([...getNotes().map(n=>n.id),...assets.map(a=>a.noteId)])));
 handle('note:attach',async value=>{
  const noteId=uuid.parse(value),result=await dialog.showOpenDialog(window()!,{title:'Add images or audio to your note',properties:['openFile','multiSelections'],filters:[{name:'Images and audio',extensions:Object.keys(types).map(ext=>ext.slice(1))}]});
  if(result.canceled)return [];
  if(result.filePaths.length>20)throw new Error('Add up to 20 attachments at a time.');
  const selections=result.filePaths.map(file=>{const ext=path.extname(file).toLowerCase(),type=types[ext];if(!type)throw new Error('Unsupported image or audio format.');const stat=fs.statSync(file);if(!stat.isFile()||stat.size>100*1024*1024)throw new Error('Each attachment must be a file smaller than 100 MB.');return {file,ext,type};});
  fs.mkdirSync(directory,{recursive:true});
  const added=selections.map(({file,ext,type})=>{const id=randomUUID(),target=path.join(directory,id+ext);fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);return {id,noteId,name:path.basename(file),kind:type[0],mime:type[1],url:'noteasset://'+id,file:path.basename(target)};});
  assets.push(...added);database.replace('assets',assets);return added.map(publicAsset);
 });
 const resolveAsset=(id:string)=>{const a=assets.find(a=>a.id===uuid.parse(id));if(!a)throw new Error('Attachment not found.');const file=path.resolve(directory,a.file);if(path.dirname(file)!==path.resolve(directory))throw new Error('Invalid attachment path.');return {a,file};};
 handle('note:asset:open',async value=>{const {file}=resolveAsset(value);const error=await shell.openPath(file);if(error)throw new Error(error);});
 protocol.handle('noteasset',request=>{
  try{
   if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});
   const {a,file}=resolveAsset(new URL(request.url).hostname),size=fs.statSync(file).size;
   const headers:Record<string,string>={'Content-Type':a.mime,'Accept-Ranges':'bytes','Cache-Control':'no-store'};let start=0,end=size-1,status=200;
   const range=request.headers.get('range');if(range){const match=/^bytes=(\d+)-(\d*)$/.exec(range);if(!match)return new Response(null,{status:416});start=Number(match[1]);end=match[2]?Math.min(size-1,Number(match[2])):size-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start)return new Response(null,{status:416});status=206;headers['Content-Range']=`bytes ${start}-${end}/${size}`;}
   headers['Content-Length']=String(Math.max(0,end-start+1));const body=request.method==='HEAD'||!size?null:Readable.toWeb(fs.createReadStream(file,{start,end})) as ReadableStream<Uint8Array>;return new Response(body,{status,headers});
  }catch{return new Response('Attachment unavailable',{status:404});}
 });
 handle('note:assist',async value=>{
  const input=z.object({text:z.string().max(1000000),titled:z.boolean().optional(),recordingId:uuid.optional(),transcriptJobId:uuid.optional(),action:z.enum(['summary','tasks','decisions','followup','questions','custom']),instruction:z.string().max(8002),model:noteModelSchema,device:z.enum(['auto','cpu','cuda'])}).parse(value);
  let text=input.text;
  if(input.recordingId){const recording=getRecordings().find(r=>r.id===input.recordingId);if(!recording)throw new Error('Recording not found.');text=recording.segments.map(s=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}] ${s.text}`).join('\n');}
  if(input.transcriptJobId){
   const jobs=database.list<{id:string;cacheKey?:string}>('jobs');
   const job=jobs.find(j=>j.id===input.transcriptJobId);if(!job?.cacheKey)throw new Error('Transcribe this video first.');
   const transcript=database.transcript(job.cacheKey) as {segments:{start:number;text:string}[]}|undefined;if(!transcript)throw new Error('Saved transcript is unavailable. Retry this job.');
   text=transcript.segments.map(s=>`[${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}] ${s.text}`).join('\n');
  }
  if(!text.trim())throw new Error('Write some notes or select a recording with a transcript first.');
  if(['custom','questions'].includes(input.action)&&!input.instruction.trim())throw new Error('Enter your question or instruction.');
  const instruction=input.titled?[input.instruction,noteTitleInstruction].filter(Boolean).join('\n\n'):input.instruction;
  return backend.request('makeNotes',{...input,text,instruction});
 });
 return {reload:()=>{assets=database.list<Asset>('assets');}};
}
