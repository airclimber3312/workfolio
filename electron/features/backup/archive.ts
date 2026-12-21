import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip,createGunzip} from 'node:zlib';
import {z} from 'zod';
import {settingsSchema,transcriptSchema} from '../../../shared/schema';
import type {BackupProgress} from '../../../shared/backupProgress';
import {WorkspaceDatabase} from '../../infrastructure/database';
import {callCalendarSchema} from '../../../shared/careerCalls';
import {careerBackupSchema,careerBackup,restoreCareer,calendarBackup,restoreCallCalendar} from '../career/backup';
import {backupRecordKinds,backupRecordPath,backupRecordsSchema,prepareBackupRecords,readBackupRecords} from './records';

const uuid=z.string().uuid(),key=z.string().regex(/^[a-f0-9]{64}$/),tags=z.array(z.string().max(40)).max(100).optional();
const row=z.object({id:uuid}).passthrough();
const attachmentTypes:Record<string,[string,string]>={'.png':['image','image/png'],'.jpg':['image','image/jpeg'],'.jpeg':['image','image/jpeg'],'.webp':['image','image/webp'],'.gif':['image','image/gif'],'.wav':['audio','audio/wav'],'.mp3':['audio','audio/mpeg'],'.m4a':['audio','audio/mp4'],'.ogg':['audio','audio/ogg'],'.webm':['audio','audio/webm'],'.flac':['audio','audio/flac']};
const manifestSchema=z.object({format:z.literal('workfolio-backup'),version:z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(4)]),createdAt:z.number(),
 scope:z.enum(['all','career','calendar']).default('all'),settings:settingsSchema,career:careerBackupSchema.optional(),callCalendar:callCalendarSchema.optional(),
 jobs:z.array(row.extend({createdAt:z.number(),state:z.string(),media:z.object({path:z.string(),name:z.string(),size:z.number(),duration:z.number()}).passthrough(),settings:settingsSchema,cacheKey:key.optional(),audioFiles:z.array(z.object({path:z.string(),name:z.string(),size:z.number(),duration:z.number()}).passthrough()).optional(),tags})),
 recordings:z.array(row.extend({name:z.string(),path:z.string(),createdAt:z.number(),status:z.enum(['recording','completed','interrupted']),options:z.object({name:z.string(),screen:z.boolean(),microphone:z.boolean(),systemAudio:z.boolean(),transcribe:z.boolean(),notes:z.boolean()}).passthrough(),segments:z.array(z.object({start:z.number(),end:z.number(),text:z.string()})),notes:z.string(),tags})),
 notes:z.array(row.extend({title:z.string(),body:z.string(),updatedAt:z.number(),html:z.string().optional(),markdown:z.string().optional(),assets:z.array(row.extend({url:z.string(),name:z.string(),kind:z.enum(['image','audio'])})).optional(),tags})),
 assets:z.array(row.extend({noteId:uuid,file:z.string(),mime:z.string(),url:z.string(),name:z.string(),kind:z.enum(['image','audio'])}).refine(a=>{const ext=path.extname(a.file).toLowerCase(),type=attachmentTypes[ext];return a.file===a.id+ext&&!!type&&a.kind===type[0]&&a.mime===type[1];},'Unsupported or invalid note attachment.')),
 transcripts:z.array(z.object({key,data:transcriptSchema})),
 records:backupRecordsSchema.default([]),
 files:z.array(z.object({id:uuid,source:z.string(),name:z.string().max(300),size:z.number().int().min(0).max(1024**4),sha256:key,assetId:uuid.optional(),document:z.object({profileId:uuid,documentId:uuid,variant:z.enum(['html','original.html','pdf'])}).optional(),media:z.literal(true).optional()})).max(100000),missing:z.array(z.string())
});
type Progress=(value:BackupProgress)=>void;
const identity=(file:string)=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
type BackupFile=z.infer<typeof manifestSchema>['files'][number];
type BackupOptions={scope?:'all'|'career'|'calendar';includeMedia?:boolean};
const documentPath=(root:string,entry:NonNullable<BackupFile['document']>)=>path.join(root,'career','profile-documents',entry.profileId,entry.documentId+'.'+entry.variant);

export async function createBackup(db:WorkspaceDatabase,target:string,progress:Progress=()=>{},options:BackupOptions={}){
 const directory=fs.mkdtempSync(path.join(db.root,'backup-records-'));
 try{return await writeBackup(db,target,directory,progress,options);}
 finally{fs.rmSync(directory,{recursive:true,force:true});}
}

async function writeBackup(db:WorkspaceDatabase,target:string,directory:string,progress:Progress,options:BackupOptions){
 progress({stage:'Reading workspace data',done:0,total:0});
 const scope=options.scope??'all', full=scope==='all';
 const snapshot=db.transaction(()=>({
  format:'workfolio-backup' as const,version:4 as const,scope,createdAt:Date.now(),settings:full?db.settings():{},
  jobs:full?db.list<any>('jobs'):[],recordings:[],
  notes:full?db.list<z.infer<typeof manifestSchema>['notes'][number]>('notes').map(({recordingId,...note})=>note):[],
  assets:full?db.list<any>('assets'):[],
  transcripts:[],
  career:scope==='calendar'?undefined:careerBackup(db,true),callCalendar:scope==='calendar'?calendarBackup(db,false):undefined,files:[],missing:[],
  records:prepareBackupRecords(db,directory,scope,(done,total)=>progress({stage:'Reading workspace records',done,total,unit:'records'}))
 }),'deferred');
 const manifest=manifestSchema.parse(snapshot);
 const inputs:{source:string;metadata:Pick<BackupFile,'assetId'|'document'|'media'>;optional?:boolean}[]=[];
 for(const asset of manifest.assets)inputs.push({source:path.join(db.root,'note-assets',asset.file),metadata:{assetId:asset.id}});
 for(const {profile} of manifest.career?.profiles??[])for(const doc of profile.profileDocuments){
   const document={profileId:profile.id,documentId:doc.id,variant:doc.kind};
   inputs.push({source:documentPath(db.root,document),metadata:{document}});
   if(doc.kind==='html'){
     const original={...document,variant:'original.html' as const};
     inputs.push({source:documentPath(db.root,original),metadata:{document:original},optional:true});
   }
 }
 const mediaPaths=new Map<string,string>();
 for(const file of manifest.jobs.flatMap(j=>[j.media.path,...(j.audioFiles??[]).map(audio=>audio.path)]))if(!mediaPaths.has(identity(file)))mediaPaths.set(identity(file),file);
 if(options.includeMedia)for(const source of mediaPaths.values())inputs.push({source,metadata:{media:true}});
 if(inputs.some(input=>identity(input.source)===identity(target))||mediaPaths.has(identity(target)))throw new Error('Choose a separate backup filename.');
 const available:{source:string;metadata:Pick<BackupFile,'assetId'|'document'|'media'>;size:number}[]=[];
 let done=0;
 for(const {source,metadata,optional} of inputs){
  progress({stage:'Checking files',done:done++,total:inputs.length,unit:'files'});
  if(!fs.existsSync(source)){if(!optional)manifest.missing.push(source);continue;}
  const stat=fs.lstatSync(source);
  if(!stat.isFile()||stat.isSymbolicLink())throw new Error('Backup requires a regular file: '+source);
  available.push({source,metadata,size:stat.size});
 }
 const total=available.reduce((bytes,file)=>bytes+file.size,0);
 progress({stage:'Checking files',done:inputs.length,total:inputs.length,unit:'files'});
 done=0;
 for(const {source,metadata,size} of available){
  const hash=createHash('sha256');
  let read=0;
  for await(const chunk of fs.createReadStream(source)){
   hash.update(chunk);read+=chunk.length;done+=chunk.length;
   progress({stage:'Checking file contents',done,total,unit:'bytes'});
  }
  if(read!==size)throw new Error('A file changed during backup. Try again: '+path.basename(source));
  manifest.files.push({id:randomUUID(),source,name:path.basename(source),size,sha256:hash.digest('hex'),...metadata});
 }
 const json=Buffer.from(JSON.stringify(manifest)),header=Buffer.alloc(4);if(json.length>256*1024*1024)throw new Error('Backup metadata exceeds 256 MB.');header.writeUInt32BE(json.length);
 const contents=[
  ...manifest.records.map(record=>({...record,source:backupRecordPath(directory,record.kind),name:record.kind})),
  ...manifest.files,
 ];
 const archiveBytes=contents.reduce((bytes,item)=>bytes+item.size,0);
 done=0;
 progress({stage:'Compressing backup',done,total:archiveBytes,unit:'bytes'});
 async function* content(){yield header;yield json;for(const file of contents){const hash=createHash('sha256');let size=0;for await(const chunk of fs.createReadStream(file.source)){hash.update(chunk);size+=chunk.length;done+=chunk.length;progress({stage:'Compressing backup',done,total:archiveBytes,unit:'bytes'});yield chunk;}if(size!==file.size||hash.digest('hex')!==file.sha256)throw new Error('A file changed during backup. Try again: '+file.name);}}
 const temp=target+'.'+randomUUID()+'.tmp';
 try{await pipeline(Readable.from(content()),createGzip({level:6}),fs.createWriteStream(temp,{flags:'wx'}));fs.renameSync(temp,target);return {path:target,missing:manifest.missing.length};}
 finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}

// Length-framed gzip archive. Only generated IDs become filesystem paths on restore.
export async function inspectBackup(file:string,root:string,progress:Progress=()=>{}){
 progress({stage:'Reading backup',done:0,total:0});
 const stage=path.join(root,'restore-'+randomUUID());fs.mkdirSync(stage,{recursive:true});
 const source=fs.createReadStream(file),gunzip=createGunzip();source.on('error',error=>gunzip.destroy(error));source.pipe(gunzip);
 const iterator=gunzip[Symbol.asyncIterator]();let buffer=Buffer.alloc(0),offset=0;
 const next=async()=>{if(offset<buffer.length)return true;const result=await iterator.next();if(result.done)return false;buffer=Buffer.from(result.value);offset=0;return true;};
 const read=async(size:number)=>{const result=Buffer.alloc(size);let copied=0;while(copied<size){if(!await next())throw new Error('Incomplete backup.');const count=Math.min(size-copied,buffer.length-offset);buffer.copy(result,copied,offset,offset+count);offset+=count;copied+=count;}return result;};
 try{
  const length=(await read(4)).readUInt32BE();if(!length||length>256*1024*1024)throw new Error('Invalid backup header.');
  const manifest=manifestSchema.parse(JSON.parse((await read(length)).toString('utf8')));
  const kinds=new Set(manifest.records.map(record=>record.kind));
  if(manifest.version===3||manifest.version===4){
   const expected=backupRecordKinds(manifest.scope,manifest.version);
   if(kinds.size!==manifest.records.length||kinds.size!==expected.length||expected.some(kind=>!kinds.has(kind))||
    (manifest.scope!=='calendar'&&!manifest.career)||manifest.transcripts.length||manifest.career?.applications.length||manifest.career?.documents.length)throw new Error('Invalid backup record sections.');
  }else if(manifest.records.length)throw new Error('Invalid backup record sections.');
  if(manifest.version===4&&manifest.recordings.length)throw new Error('Invalid recording history in backup.');
  const ids=manifest.files.map(f=>f.id);if(new Set(ids).size!==ids.length)throw new Error('Duplicate backup file IDs.');
  if(manifest.scope==='calendar'&&(!manifest.callCalendar||manifest.files.length))throw new Error('Invalid call calendar backup.');
  const destinations=new Set<string>(), assets=new Set(manifest.assets.map(asset=>asset.id));
  const docs=new Map(manifest.career?.profiles.flatMap(({profile})=>profile.profileDocuments.map(doc=>[profile.id+'/'+doc.id,doc.kind]))??[]);
  const media=new Set([...manifest.jobs.flatMap(job=>[identity(job.media.path),...(job.audioFiles??[]).map(audio=>identity(audio.path))]),...manifest.recordings.map(recording=>identity(recording.path))]);
  for(const entry of manifest.files){
   if(Number(!!entry.assetId)+Number(!!entry.document)+Number(!!entry.media)!==1)throw new Error('Invalid backup file association.');
   let destination=entry.assetId||identity(entry.source);
   if(entry.assetId&&!assets.has(entry.assetId))throw new Error('Unknown attachment in backup.');
   if(entry.media&&!media.has(destination))throw new Error('Unknown media in backup.');
   if(entry.document){
    const {profileId,documentId,variant}=entry.document,kind=docs.get(profileId+'/'+documentId);
    if(kind!==variant&&!(kind==='html'&&variant==='original.html'))throw new Error('Unknown profile document in backup.');
    destination=profileId+'/'+documentId+'.'+variant;
   }
   if(destinations.has(destination))throw new Error('Duplicate backup destination.');
   destinations.add(destination);
  }
  const entries=[
   ...manifest.records.map(record=>({...record,target:backupRecordPath(stage,record.kind),name:record.kind})),
   ...manifest.files.map(file=>({...file,target:path.join(stage,file.id)})),
  ];
  let done=0;const total=entries.reduce((n,f)=>n+f.size,0);if(total>1024**4)throw new Error('Backup exceeds 1 TB.');
  for(const entry of entries){const fd=fs.openSync(entry.target,'wx'),hash=createHash('sha256');let remaining=entry.size;
   try{while(remaining){if(!await next())throw new Error('Incomplete backup file.');const size=Math.min(remaining,buffer.length-offset),chunk=buffer.subarray(offset,offset+size);let written=0;while(written<size)written+=fs.writeSync(fd,chunk,written,size-written);hash.update(chunk);offset+=size;remaining-=size;done+=size;progress({stage:'Verifying backup',done,total,unit:'bytes'});}}finally{fs.closeSync(fd);}
   if(hash.digest('hex')!==entry.sha256)throw new Error('Backup checksum failed: '+entry.name);
  }
  if(await next())throw new Error('Unexpected data after backup files.');
  let checked=0;
  const recordCount=manifest.records.reduce((sum,entry)=>sum+entry.count,0);
  for(const entry of manifest.records){
   for(const _ of readBackupRecords(stage,entry.kind,manifest.records)){
    progress({stage:'Validating workspace records',done:++checked,total:recordCount,unit:'records'});
   }
  }
  return {manifest,stage,dispose:()=>fs.rmSync(stage,{recursive:true,force:true})};
 }catch(error){fs.rmSync(stage,{recursive:true,force:true});throw error;}
 finally{source.destroy();gunzip.destroy();}
}

export function restoreBackup(db:WorkspaceDatabase,backup:Awaited<ReturnType<typeof inspectBackup>>,progress:Progress=()=>{}){
 progress({stage:'Preparing restore',done:0,total:0});
 const m=structuredClone(backup.manifest),assetRoot=path.join(db.root,'note-assets'),createdAssets:string[]=[],replacedDocuments:{target:string;previous:string}[]=[];
 const recordCount=m.records.reduce((sum,entry)=>sum+entry.count,0);
 let restoredRecords=0;
 const restoreRecord=()=>progress({stage:'Updating workspace data',done:++restoredRecords,total:recordCount,unit:'records'});
 const streamed=m.version>=3?{
  applications:readBackupRecords(backup.stage,'applications',m.records),
  documents:readBackupRecords(backup.stage,'documents',m.records),
  onRecord:restoreRecord,
 }:undefined;
 const installBytes=m.files.reduce((size,file)=>size+file.size,0),copyBuffer=Buffer.allocUnsafe(1024*1024);
 let installed=0;
 const archivedMedia=new Map<string,string>();
 const install=(entry:BackupFile,target:string,replace=false)=>{
  fs.mkdirSync(path.dirname(target),{recursive:true});
  const root=fs.realpathSync(db.root),folder=fs.realpathSync(path.dirname(target)),relative=path.relative(root,folder);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw new Error('Backup destination is outside the workspace.');
  if(replace&&fs.existsSync(target)){
   if(!fs.lstatSync(target).isFile()||fs.lstatSync(target).isSymbolicLink())throw new Error('Profile document destination is linked or invalid.');
   const previous=path.join(backup.stage,'previous-'+entry.id);
   fs.renameSync(target,previous);replacedDocuments.push({target,previous});
  }
  const source=fs.openSync(path.join(backup.stage,entry.id),'r');
  try{
   const destination=fs.openSync(target,'wx');
   createdAssets.push(target);
   try{
    for(let count=fs.readSync(source,copyBuffer,0,copyBuffer.length,null);count;count=fs.readSync(source,copyBuffer,0,copyBuffer.length,null)){
     let offset=0;
     while(offset<count)offset+=fs.writeSync(destination,copyBuffer,offset,count-offset);
     installed+=count;
     progress({stage:'Restoring files',done:installed,total:installBytes,unit:'bytes'});
    }
   }finally{fs.closeSync(destination);}
  }finally{fs.closeSync(source);}
 };
 fs.mkdirSync(assetRoot,{recursive:true});
 try{
  if(m.files.length)progress({stage:'Restoring files',done:0,total:installBytes,unit:'bytes'});
  for(const entry of m.files){
   if(entry.document)install(entry,documentPath(db.root,entry.document),true);
   if(entry.media){
    const extension=path.extname(entry.source).toLowerCase();
    const basename=path.basename(entry.name,path.extname(entry.name)).replace(/[^\p{L}\p{N} ._-]/gu,'_').slice(0,120).replace(/[. ]+$/,'')||'media';
    const target=path.join(db.root,'restored-media',randomUUID(),basename+(/^\.[a-z0-9]{1,10}$/.test(extension)?extension:''));
    install(entry,target);
    archivedMedia.set(identity(entry.source),target);
   }
  }
  if(m.scope==='calendar'){
   progress({stage:'Updating workspace data',done:0,total:0});
   restoreCallCalendar(db,m.callCalendar);
   return settingsSchema.parse(db.settings());
  }
  if(m.scope==='career'){
   progress({stage:'Updating workspace data',done:0,total:recordCount,unit:'records'});
   if(!m.career)throw new Error('Career data is missing from this backup.');
   db.transaction(()=>restoreCareer(db,m.career!,streamed));
   return settingsSchema.parse(db.settings());
  }
  for(const a of m.assets){
   const old=a.id,newId=randomUUID(),ext=path.extname(a.file).toLowerCase();if(!/^\.[a-z0-9]{1,8}$/.test(ext))throw new Error('Invalid attachment extension.');
   const archived=m.files.find(f=>f.assetId===old),target=path.join(assetRoot,newId+ext);
   if(archived)install(archived,target);
   a.id=newId;a.file=newId+ext;a.url='noteasset://'+newId;
   for(const note of m.notes){for(const field of ['body','html','markdown'] as const)if(note[field])note[field]=note[field]!.split('noteasset://'+old).join(a.url);for(const asset of note.assets||[])if(asset.id===old){asset.id=newId;asset.url=a.url;}}
  }
  const current=settingsSchema.parse(db.settings());
  const settings=settingsSchema.parse({...m.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:current.recordingDirectory,outputDirectory:current.outputDirectory});
  for(const r of m.recordings){const restored=archivedMedia.get(identity(r.path));if(restored){r.path=restored;r.mediaDeleted=false;}r.renamePending=false;r.managedPath=r.path;if(r.status==='recording'){r.status='interrupted';r.pausedAt=undefined;}}
  for(const job of m.jobs){const restored=archivedMedia.get(identity(job.media.path));if(restored){job.media.path=restored;job.mediaDeleted=false;}for(const audio of job.audioFiles??[])audio.path=archivedMedia.get(identity(audio.path))??audio.path;job.settings={...job.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:settings.recordingDirectory,outputDirectory:settings.outputDirectory};if(!['Completed','Failed','Cancelled'].includes(job.state)){job.state='Cancelled';job.message='Restored history. Retry to start processing.';}}
  progress({stage:'Updating workspace data',done:0,total:recordCount,unit:'records'});
  db.transaction(()=>{
   db.setSettings(settings);db.replace('notes',m.notes);
   if(m.version<4)db.replace('recordings',m.recordings);
   db.replace('jobs',m.jobs);db.replace('assets',m.assets);db.clearTranscripts();
   const transcripts=streamed?readBackupRecords(backup.stage,'transcripts',m.records):m.transcripts;
   for(const t of transcripts){
    t.data.file=archivedMedia.get(identity(t.data.file))??t.data.file;
    t.data.settings={...t.data.settings,pythonPath:'',ffmpegPath:'',canaryPythonPath:'',recordingDirectory:settings.recordingDirectory,outputDirectory:settings.outputDirectory};
    db.putTranscript(t.key,t.data);
    if(streamed)restoreRecord();
   }
   if(m.career)restoreCareer(db,m.career,streamed);
  });
  return settings;
 }catch(error){for(const file of createdAssets)if(fs.existsSync(file))fs.unlinkSync(file);for(const {target,previous} of replacedDocuments.reverse())fs.renameSync(previous,target);throw error;}
}
