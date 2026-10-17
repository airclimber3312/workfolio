import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip,createGunzip} from 'node:zlib';
import {z} from 'zod';
import {settingsSchema,transcriptSchema} from '../../../shared/schema';
import {WorkspaceDatabase} from '../../infrastructure/database';
import {careerBackupSchema,careerBackup,restoreCareer} from '../career/backup';

const uuid=z.string().uuid(),key=z.string().regex(/^[a-f0-9]{64}$/),tags=z.array(z.string().max(40)).max(100).optional();
const row=z.object({id:uuid}).passthrough();
const attachmentTypes:Record<string,[string,string]>={'.png':['image','image/png'],'.jpg':['image','image/jpeg'],'.jpeg':['image','image/jpeg'],'.webp':['image','image/webp'],'.gif':['image','image/gif'],'.wav':['audio','audio/wav'],'.mp3':['audio','audio/mpeg'],'.m4a':['audio','audio/mp4'],'.ogg':['audio','audio/ogg'],'.webm':['audio','audio/webm'],'.flac':['audio','audio/flac']};
const manifestSchema=z.object({format:z.literal('workfolio-backup'),version:z.literal(1),createdAt:z.number(),
 settings:settingsSchema,career:careerBackupSchema.optional(),
 jobs:z.array(row.extend({createdAt:z.number(),state:z.string(),media:z.object({path:z.string(),name:z.string(),size:z.number(),duration:z.number()}).passthrough(),settings:settingsSchema,cacheKey:key.optional(),tags})),
 recordings:z.array(row.extend({name:z.string(),path:z.string(),createdAt:z.number(),status:z.enum(['recording','completed','interrupted']),options:z.object({name:z.string(),screen:z.boolean(),microphone:z.boolean(),systemAudio:z.boolean(),transcribe:z.boolean(),notes:z.boolean()}).passthrough(),segments:z.array(z.object({start:z.number(),end:z.number(),text:z.string()})),notes:z.string(),tags})),
 notes:z.array(row.extend({title:z.string(),body:z.string(),updatedAt:z.number(),html:z.string().optional(),markdown:z.string().optional(),assets:z.array(row.extend({url:z.string(),name:z.string(),kind:z.enum(['image','audio'])})).optional(),tags})),
 assets:z.array(row.extend({noteId:uuid,file:z.string(),mime:z.string(),url:z.string(),name:z.string(),kind:z.enum(['image','audio'])}).refine(a=>{const ext=path.extname(a.file).toLowerCase(),type=attachmentTypes[ext];return a.file===a.id+ext&&!!type&&a.kind===type[0]&&a.mime===type[1];},'Unsupported or invalid note attachment.')),
 transcripts:z.array(z.object({key,data:transcriptSchema})),
 files:z.array(z.object({id:uuid,source:z.string(),name:z.string().max(300),size:z.number().int().min(0).max(1024**4),sha256:key,assetId:uuid})).max(100000),missing:z.array(z.string())
});
export type BackupProgress={stage:string;done:number;total:number};
type Progress=(value:BackupProgress)=>void;
const hashFile=async(file:string)=>{const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('hex');};
const identity=(file:string)=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
export async function createBackup(db:WorkspaceDatabase,target:string,progress:Progress=()=>{}){
 const snapshot=db.transaction(()=>({format:'workfolio-backup' as const,version:1 as const,createdAt:Date.now(),settings:db.settings(),jobs:db.list<any>('jobs'),recordings:db.list<any>('recordings'),notes:db.list<any>('notes'),assets:db.list<any>('assets'),transcripts:db.connection.prepare('SELECT cache_key,data FROM transcripts').all().map(r=>({key:r.cache_key,data:JSON.parse(String(r.data))})),files:[],missing:[]}));
 const manifest=manifestSchema.parse({...snapshot,career:db.transaction(()=>careerBackup(db))}),paths=new Set<string>();
 for(const a of manifest.assets){if(path.basename(a.file)!==a.file)throw new Error('Invalid attachment filename.');paths.add(path.join(db.root,'note-assets',a.file));}
 if([...paths,...manifest.recordings.map(r=>r.path),...manifest.jobs.map(j=>j.media.path)].some(file=>identity(file)===identity(target))||identity(target).startsWith(identity(db.root)+path.sep)&&!target.endsWith('.wfb.gz'))throw new Error('Choose a separate .wfb.gz backup file.');
 const seen=new Set<string>();let done=0;
 for(const file of paths){
  if(seen.has(identity(file)))continue;seen.add(identity(file));
  progress({stage:'Checking files',done:done++,total:paths.size});
  if(!fs.existsSync(file)){manifest.missing.push(file);continue;}
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file).toLowerCase()!==path.resolve(file).toLowerCase())throw new Error('Backup requires regular, unlinked files: '+file);
  manifest.files.push({id:randomUUID(),source:file,name:path.basename(file),size:stat.size,sha256:await hashFile(file),assetId:manifest.assets.find(a=>identity(path.join(db.root,'note-assets',a.file))===identity(file))!.id});
 }
 const json=Buffer.from(JSON.stringify(manifest)),header=Buffer.alloc(4);if(json.length>256*1024*1024)throw new Error('Backup metadata exceeds 256 MB.');header.writeUInt32BE(json.length);
 const total=manifest.files.reduce((n,f)=>n+f.size,0);done=0;
 async function* content(){yield header;yield json;for(const file of manifest.files){const hash=createHash('sha256');let size=0;for await(const chunk of fs.createReadStream(file.source)){hash.update(chunk);size+=chunk.length;done+=chunk.length;progress({stage:'Compressing',done,total});yield chunk;}if(size!==file.size||hash.digest('hex')!==file.sha256)throw new Error('A file changed during backup. Try again: '+file.name);}}
 const temp=target+'.'+randomUUID()+'.tmp';
 try{await pipeline(Readable.from(content()),createGzip({level:6}),fs.createWriteStream(temp,{flags:'wx'}));fs.renameSync(temp,target);return {path:target,missing:manifest.missing.length};}
 finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}

// Length-framed gzip archive. Only generated IDs become filesystem paths on restore.
export async function inspectBackup(file:string,root:string,progress:Progress=()=>{}){
 const stage=path.join(root,'restore-'+randomUUID());fs.mkdirSync(stage,{recursive:true});
 const source=fs.createReadStream(file),gunzip=createGunzip();source.on('error',error=>gunzip.destroy(error));source.pipe(gunzip);
 const iterator=gunzip[Symbol.asyncIterator]();let buffer=Buffer.alloc(0),offset=0;
 const next=async()=>{if(offset<buffer.length)return true;const result=await iterator.next();if(result.done)return false;buffer=Buffer.from(result.value);offset=0;return true;};
 const read=async(size:number)=>{const result=Buffer.alloc(size);let copied=0;while(copied<size){if(!await next())throw new Error('Incomplete backup.');const count=Math.min(size-copied,buffer.length-offset);buffer.copy(result,copied,offset,offset+count);offset+=count;copied+=count;}return result;};
 try{
  const length=(await read(4)).readUInt32BE();if(!length||length>256*1024*1024)throw new Error('Invalid backup header.');
  const manifest=manifestSchema.parse(JSON.parse((await read(length)).toString('utf8')));
  const ids=manifest.files.map(f=>f.id);if(new Set(ids).size!==ids.length)throw new Error('Duplicate backup file IDs.');
  let done=0;const total=manifest.files.reduce((n,f)=>n+f.size,0);if(total>1024**4)throw new Error('Backup exceeds 1 TB.');
  for(const entry of manifest.files){const target=path.join(stage,entry.id),fd=fs.openSync(target,'wx'),hash=createHash('sha256');let remaining=entry.size;
   try{while(remaining){if(!await next())throw new Error('Incomplete backup file.');const size=Math.min(remaining,buffer.length-offset),chunk=buffer.subarray(offset,offset+size);let written=0;while(written<size)written+=fs.writeSync(fd,chunk,written,size-written);hash.update(chunk);offset+=size;remaining-=size;done+=size;progress({stage:'Verifying backup',done,total});}}finally{fs.closeSync(fd);}
   if(hash.digest('hex')!==entry.sha256)throw new Error('Backup checksum failed: '+entry.name);
  }
  if(await next())throw new Error('Unexpected data after backup files.');
  return {manifest,stage,dispose:()=>fs.rmSync(stage,{recursive:true,force:true})};
 }catch(error){fs.rmSync(stage,{recursive:true,force:true});throw error;}
 finally{source.destroy();gunzip.destroy();}
}

export function restoreBackup(db:WorkspaceDatabase,backup:Awaited<ReturnType<typeof inspectBackup>>){
 const m=structuredClone(backup.manifest),assetRoot=path.join(db.root,'note-assets'),createdAssets:string[]=[];
 fs.mkdirSync(assetRoot,{recursive:true});
 try{
  for(const a of m.assets){
   const old=a.id,newId=randomUUID(),ext=path.extname(a.file).toLowerCase();if(!/^\.[a-z0-9]{1,8}$/.test(ext))throw new Error('Invalid attachment extension.');
   const archived=m.files.find(f=>f.assetId===old),target=path.join(assetRoot,newId+ext);
   if(archived){createdAssets.push(target);fs.copyFileSync(path.join(backup.stage,archived.id),target,fs.constants.COPYFILE_EXCL);}
   a.id=newId;a.file=newId+ext;a.url='noteasset://'+newId;
   for(const note of m.notes){for(const field of ['body','html','markdown'] as const)if(note[field])note[field]=note[field]!.split('noteasset://'+old).join(a.url);for(const asset of note.assets||[])if(asset.id===old){asset.id=newId;asset.url=a.url;}}
  }
  const current=settingsSchema.parse(db.settings());
  const settings=settingsSchema.parse({...m.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:current.recordingDirectory,outputDirectory:current.outputDirectory});
  for(const r of m.recordings){r.renamePending=false;r.managedPath=r.path;if(r.status==='recording'){r.status='interrupted';r.pausedAt=undefined;}}
  for(const job of m.jobs){job.settings={...job.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:settings.recordingDirectory,outputDirectory:settings.outputDirectory};if(!['Completed','Failed','Cancelled'].includes(job.state)){job.state='Cancelled';job.message='Restored history. Retry to start processing.';}}
  for(const transcript of m.transcripts)transcript.data.settings={...transcript.data.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:settings.recordingDirectory,outputDirectory:settings.outputDirectory};
  db.transaction(()=>{db.setSettings(settings);db.replace('notes',m.notes);db.replace('recordings',m.recordings);db.replace('jobs',m.jobs);db.replace('assets',m.assets);db.clearTranscripts();for(const t of m.transcripts)db.putTranscript(t.key,t.data);if(m.career)restoreCareer(db,m.career);});
  return settings;
 }catch(error){for(const file of createdAssets)if(fs.existsSync(file))fs.unlinkSync(file);throw error;}
}
