import {newTranscriptKey,mediaFingerprint} from './ownership';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {tagsSchema} from '../../../shared/tags';
import type { BackendEvent, Job, MediaFile, Settings } from '../../../shared/schema';
import type { Storage } from '../../infrastructure/storage';
import type { Backend } from '../../infrastructure/backend';

const mediaIdentity=(value:string)=>process.platform==='win32'?path.resolve(value).toLowerCase():path.resolve(value);
const active = ['Preparing', 'Transcribing', 'Aligning', 'Diarizing', 'Exporting'];
const isBusy=(job:Job)=>active.includes(job.state)||job.state==='Queued';
function exportConfiguration(settings:Settings,requested:Settings,diarize=false):Settings {
  const keys=['outputDirectory','outputFormats','namingTemplate','overwrite','txt','subtitles','json','columns',
    ...(diarize?['exportAfterTranscription','diarizationModel','minSpeakers','maxSpeakers','exactSpeakers']:[])] as (keyof Settings)[];
  return {...settings,...Object.fromEntries(keys.map(key=>[key,structuredClone(requested[key])]))};
}
export class Queue {
  jobs: Job[];
  private pumping = false;
  private shuttingDown = false;
  constructor(private store: Storage, private backend: Backend, private settings: () => Settings, private notify: (jobs: Job[], progressJob?: Job) => void, private persistenceError: (message: string) => void = () => {}) {
    this.jobs = store.jobs().map(job=>{
      const saved=!!job.cacheKey&&!!store.database.transcript(job.cacheKey);
      return {...job,transcriptCompletedAt:saved?(job.transcriptCompletedAt??(job.state==='Completed'?job.endedAt??job.createdAt:job.action==='export'?job.createdAt:undefined)):undefined};
    });
    backend.on('event', (event: BackendEvent) => this.event(event));
    backend.on('exit', (error: Error) => {
      for (const job of this.jobs.filter(j => active.includes(j.state))) { job.state = 'Failed'; job.error = error.message; job.message = error.message; job.endedAt = Date.now(); }
      this.save();
    });
  }
  assertMediaMovable(file:string) {if(this.jobs.some(j=>mediaIdentity(j.media.path)===mediaIdentity(file)&&(active.includes(j.state)||j.state==='Queued')))throw new Error('Wait for file transcription to finish or cancel its job before renaming.');}
  relocateMedia(oldPath:string,newPath:string) {
    for(const job of this.jobs){
      if(mediaIdentity(job.media.path)===mediaIdentity(oldPath))job.media={...job.media,path:newPath,name:path.basename(newPath)};
      if(job.audioFiles)job.audioFiles=job.audioFiles.map(audio=>mediaIdentity(audio.path)===mediaIdentity(oldPath)?{...audio,path:newPath,name:path.basename(newPath)}:audio);
    }
    this.save();
  }
  relinkMedia(id:string,media:MediaFile){
    const next=this.jobs.map(job=>job.id===id?{...job,media:{...media},mediaDeleted:false}:job);
    this.store.saveJobs(next);this.jobs=next;this.notify(this.jobs);
  }
  addExtractedAudio(id:string,audio:MediaFile){
    const next=this.jobs.map(job=>job.id===id?{...job,audioFiles:[...(job.audioFiles??[]).filter(file=>mediaIdentity(file.path)!==mediaIdentity(audio.path)),audio]}:job);
    this.store.saveJobs(next);this.jobs=next;this.notify(this.jobs);
  }
  markMediaDeleted(file:string){
    const key=mediaIdentity(file);
    for(const job of this.jobs){
      if(mediaIdentity(job.media.path)===key)job.mediaDeleted=true;
      if(job.audioFiles)job.audioFiles=job.audioFiles.filter(audio=>mediaIdentity(audio.path)!==key);
    }
    this.save();
  }
  busy() { return this.jobs.some(j => active.includes(j.state)); }
  get(id: string) { const job = this.jobs.find(j => j.id === id); if (!job) throw new Error('Job was not found.'); return job; }
  save(strict=false) { try {this.store.saveJobs(this.jobs);} catch(error) {this.persistenceError(`Could not save job history: ${(error as Error).message}`);if(strict)throw error;} this.notify(this.jobs); }
  private saveJob(job: Job, progress = false) {
    try { this.store.saveJob(job); }
    catch (error) { this.persistenceError(`Could not save job history: ${(error as Error).message}`); }
    this.notify(this.jobs, progress ? job : undefined);
  }
  renameSource(id:string,title:string,oldPath:string,newPath:string) {
    const identity=(value:string)=>process.platform==='win32'?path.resolve(value).toLowerCase():path.resolve(value);
    const next=this.jobs.map(job=>({...job,...(job.id===id?{title}:{}),...(identity(job.media.path)===identity(oldPath)?{media:{...job.media,path:newPath,name:path.basename(newPath)}}:{}),...(job.audioFiles?{audioFiles:job.audioFiles.map(audio=>identity(audio.path)===identity(oldPath)?{...audio,path:newPath,name:path.basename(newPath)}:audio)}:{})}));
    this.store.saveJobs(next);this.jobs=next;this.notify(this.jobs);
  }
  setTags(id:string,tags:string[]) {const job=this.get(id),normalized=tagsSchema.parse(tags),next=this.jobs.map(item=>item.id===id?{...item,tags:normalized}:item);this.store.saveJobs(next);job.tags=normalized;this.notify(this.jobs);}
  enqueue(media: MediaFile[], settings: Settings, tags:string[]=[], speakerOverrides:Record<string,number|null>={}, noteAfterTranscription?:Job['noteAfterTranscription']) {
    const normalizedTags=tagsSchema.parse(tags);
    const jobSettings={...settings,notePrompts:[],recordingNotePreset:'',recordingNotesPrompt:''};
    const jobs:Job[] = media.map(file => {const id=randomUUID();return {cacheKey:newTranscriptKey(),cacheOwnerId:id,cacheInputIdentity:mediaFingerprint(file.path),tags:[...normalizedTags], id, media: {...file}, settings: structuredClone(Object.hasOwn(speakerOverrides,file.path)?{...jobSettings,diarize:true,minSpeakers:null,maxSpeakers:null,exactSpeakers:speakerOverrides[file.path]}:jobSettings), state: 'Queued' as const, progress: 0, stage: 'queued', message: 'Waiting in queue', createdAt: Date.now(), outputs: [], action: 'start' as const, noteAfterTranscription};});
    const next=[...this.jobs,...jobs];this.store.saveJobs(next);this.jobs=next;this.notify(this.jobs);void this.pump();return jobs;
  }
  exportTranscripts(ids:string[], settings:Settings) {
    if(!settings.outputFormats.length)throw new Error('Select at least one output format.');
    const replacements=new Map(ids.map(id=>{
      const job=this.get(id);
      if(isBusy(job))throw new Error('Wait for '+(job.title||job.media.name)+' to finish.');
      if(!job.cacheKey||!this.store.database.transcript(job.cacheKey))throw new Error('No saved transcript for '+(job.title||job.media.name)+'.');
      const updated:Job={...job,settings:exportConfiguration(job.settings,{...settings,overwrite:ids.length===1&&settings.overwrite}),transcriptCompletedAt:job.transcriptCompletedAt??job.endedAt??job.createdAt,
        action:'export',state:'Queued',progress:0,stage:'queued',error:undefined,startedAt:undefined,endedAt:undefined,message:'Waiting to export'};
      return [id,updated];
    }));
    const next=this.jobs.map(job=>replacements.get(job.id)??job);
    this.store.saveJobs(next);
    this.jobs=next;
    this.notify(next);
    void this.pump();
  }
  async action(id: string, action: string, settings?: Settings) {
    const job = this.get(id),before=structuredClone(job),previousJobs=[...this.jobs];
    try{
    if (action === 'cancel') {
      if(job.state!=='Queued'&&!active.includes(job.state))throw new Error('This job is no longer running.');
      if (job.state === 'Queued') { job.state = 'Cancelled'; job.message = 'Cancelled'; job.endedAt = Date.now(); }
      else if (active.includes(job.state)) { job.message = 'Cancelling…'; await this.backend.send({type: 'cancel', jobId: id}); }
    } else if (action === 'remove') {
      if (active.includes(job.state)) throw new Error('Cancel this job before removing it.');
      if(job.cacheKey&&this.store.database.transcript(job.cacheKey))throw new Error('Use Delete and explicitly select transcript deletion. Retained transcripts must stay in history.');
      this.jobs = this.jobs.filter(j => j.id !== id);
    } else {
      if (active.includes(job.state) || job.state === 'Queued') throw new Error('Job is already queued or processing.');
      if (action !== 'retry' && !job.cacheKey) throw new Error('No cached result is available yet. Retry the job first.');
      if (action === 'export' && !settings) throw new Error('Export settings are required.');
      if(action==='export'&&!settings?.outputFormats.length)throw new Error('Select at least one output format.');
      if(action==='export'){
        if(!job.cacheKey||!this.store.database.transcript(job.cacheKey))throw new Error('No saved transcript is available to export.');
        job.transcriptCompletedAt??=job.endedAt??job.createdAt;
      }
      const previousSettings=job.settings;
      if (settings) {
        if (action === 'retryDiarization' || action === 'export') {
          job.settings=exportConfiguration(job.settings,settings,action==='retryDiarization');
        } else job.settings = structuredClone(settings);
      }
      if (action === 'retryDiarization') job.settings.diarize = true;
      // Reuse only this job's stages when inference settings are unchanged.
      const inferenceKeys=['model','device','computeType','language','batchSize','beamSize','temperature','vadMethod','vadOnset','vadOffset','chunkSize','initialPrompt'];
      if (action === 'retry') {const input=mediaFingerprint(job.media.path);if(input!==job.cacheInputIdentity||inferenceKeys.some(key=>(previousSettings as any)[key]!==(job.settings as any)[key]))job.cacheKey=newTranscriptKey();job.cacheOwnerId=job.id;job.cacheInputIdentity=input;}
      job.action = action === 'retryDiarization' ? 'retryDiarization' : action === 'export' ? 'export' : 'start';
      job.state = 'Queued'; job.progress = 0; job.error = undefined; job.startedAt = undefined; job.endedAt = undefined;
      job.message = action === 'export' ? 'Waiting to export' : 'Waiting in queue';
    }
    this.save(true);
    }catch(error){this.jobs=previousJobs;for(const key of Object.keys(job))if(!(key in before))delete (job as any)[key];Object.assign(job,before);throw error;}
    void this.pump();
  }
  remove(id:string){const next=this.jobs.filter(job=>job.id!==id);this.store.saveJobs(next);this.jobs=next;this.notify(this.jobs);}
  clearCompleted() { this.jobs = this.jobs.filter(j => j.state !== 'Completed'||!!j.cacheKey&&!!this.store.database.transcript(j.cacheKey)); this.save(); }
  shutdown() { this.shuttingDown = true; }
  async pump() {
    if (this.pumping || this.shuttingDown) return;
    this.pumping = true;
    try {
      while (!this.shuttingDown) {
        const running = this.jobs.filter(job => active.includes(job.state));
        const canExport = !running.some(job => job.action === 'export');
        const canTranscribe = running.filter(job => job.action !== 'export').length < this.settings().concurrency;
        const job = this.jobs.find(job => job.state === 'Queued' && (job.action === 'export' ? canExport : canTranscribe));
        if (!job) break;
        if(!job.cacheKey){job.cacheKey=newTranscriptKey();job.cacheOwnerId=job.id;}
        const exporting = job.action === 'export';
        job.state = exporting ? 'Exporting' : 'Preparing';
        if (exporting) {job.stage = 'exporting'; job.message = 'Preparing export';}
        job.startedAt = Date.now(); job.endedAt = undefined; this.saveJob(job);
        try {
          await this.backend.send({type: job.action || 'start', jobId: job.id, inputFile: job.media.path, settings: job.settings, cacheKey: job.cacheKey, token: !exporting && job.settings.diarize ? this.store.token() : undefined});
        } catch (error) {
          const current = this.jobs.find(item => item.id === job.id && active.includes(item.state));
          if (!current) continue;
          current.state = 'Failed'; current.error = (error as Error).message;
          current.message = current.error; current.endedAt = Date.now(); this.saveJob(current);
        }
      }
    } finally { this.pumping = false; }
  }
  private event(event: BackendEvent) {
    const job = this.jobs.find(j => j.id === event.jobId);
    if (!job || !active.includes(job.state)) return;
    if (event.type === 'progress') {
      const stage = event.stage || job.stage;
      const progress = event.progress ?? job.progress;
      const message = event.message || job.message;
      const cacheKey = event.cacheKey || job.cacheKey;
      const state = job.action === 'export' ? 'Exporting' :
        ({transcription: 'Transcribing', 'voice detection': 'Transcribing', 'language detection': 'Transcribing', alignment: 'Aligning', diarization: 'Diarizing', 'assigning speakers': 'Diarizing', exporting: 'Exporting'} as Record<string, Job['state']>)[stage] || 'Preparing';
      if (stage === job.stage && progress === job.progress && message === job.message && state === job.state && cacheKey === job.cacheKey) return;
      Object.assign(job, {stage, progress, message, state, cacheKey});
      this.saveJob(job, true);
      return;
    } else if (['complete', 'error', 'cancelled'].includes(event.type)) {
      if (event.cacheKey) job.cacheKey = event.cacheKey;
      job.state = event.type === 'complete' ? 'Completed' : event.type === 'error' ? 'Failed' : 'Cancelled';
      job.endedAt = Date.now();
      job.message = event.type === 'complete' && job.action === 'export' ? 'Files exported' : event.message || job.state;
      if (event.type === 'complete') { if(job.action!=='export')job.transcriptCompletedAt=job.endedAt; job.progress = 1; job.outputs = [...new Set([...job.outputs, ...(event.outputs || [])])]; }
      if (event.type === 'error') job.error = job.message;
    } else return;
    this.saveJob(job); void this.pump();
  }
}
