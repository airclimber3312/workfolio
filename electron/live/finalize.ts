import path from 'node:path';
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import type {Row} from '../../shared/domain';
import type {Job,Settings,Transcript,MediaFile} from '../../shared/schema';
import type {Repository} from '../workspace/repository';
import type {Backend} from '../backend';
import type {Queue} from '../queue';
export class RecordingFinalizer{
 private running=new Set<string>();private indexing=new Map<string,Promise<void>>();
 constructor(private repo:Repository,private backend:Backend,private queue:Queue,private settings:()=>Settings,private token:()=>boolean,private trust:(media:MediaFile,folder:string)=>void,private changed:()=>void){}
 async index(job:Job,transcript?:Transcript){const previous=this.indexing.get(job.id);if(previous)await previous;const operation=this.performIndex(job,transcript);this.indexing.set(job.id,operation);try{await operation;}finally{if(this.indexing.get(job.id)===operation)this.indexing.delete(job.id);}}
 private async performIndex(job:Job,transcript?:Transcript){if(!job.cacheKey||job.state!=='Completed')return;const value=transcript||await this.backend.request('transcript',{cacheKey:job.cacheKey}) as Transcript;const previous=(await this.repo.list('transcripts',{jobId:job.id,limit:1}))[0];const result=await this.repo.save('transcripts',{...(previous||{}),id:previous?.id||job.id,jobId:job.id,profileId:previous?previous.profileId:job.profileId&&await this.repo.get('profiles',job.profileId)?job.profileId:'00000000-0000-4000-8000-000000000001',title:previous?.title||job.media.name,language:value.language,duration:value.duration,model:value.model,status:'completed',segments:value.segments,speakers:value.speakers,notes:previous?.notes||[],tags:previous?.tags||[],cacheKey:job.cacheKey});
  for(const old of await this.repo.list('transcript_segments',{transcriptId:result.id,limit:500}))await this.repo.remove('transcript_segments',old.id);
  for(const old of await this.repo.list('speakers',{transcriptId:result.id,limit:500}))await this.repo.remove('speakers',old.id);
  await this.repo.batch([...value.segments.map(segment=>({entity:'transcript_segments' as const,value:{id:randomUUID(),transcriptId:result.id,...segment}})),...Object.entries(value.speakers).map(([rawId,name])=>({entity:'speakers' as const,value:{id:randomUUID(),transcriptId:result.id,rawId,name,color:''}}))]);this.changed();
 }
 private async wait(id:string){while(true){const job=this.queue.get(id);if(job.state==='Completed')return job;if(job.state==='Failed'||job.state==='Cancelled')throw Error(job.error||job.message);await new Promise(resolve=>setTimeout(resolve,500));}}
 validate(recording:Row,diarize:boolean){if(this.running.has(recording.id))throw Error('This recording is already being finalized.');if(diarize&&!this.token())throw Error('Save your Hugging Face token in Settings before final diarization.');if(![recording.micPath,recording.remotePath,recording.path].some(file=>file&&fs.existsSync(file)))throw Error('Recording media is unavailable.');}
 async run(recording:Row,diarize:boolean){if(this.running.has(recording.id))throw Error('This recording is already being finalized.');if(diarize&&!this.token())throw Error('Save your Hugging Face token before final diarization.');this.running.add(recording.id);const folder=path.dirname(recording.path),configuration=this.settings();let detectedLanguage:string|null=configuration.language;
  await this.repo.save('recordings',{...recording,transcriptionStatus:'processing',error:'',diarizationStatus:diarize?'processing':recording.diarizationStatus});this.changed();
  try{const tracks=[{kind:'mic',file:recording.micPath},{kind:'remote',file:recording.remotePath}].filter(track=>track.file&&fs.existsSync(track.file));if(!tracks.length)tracks.push({kind:'remote',file:recording.path});
   const segments:Transcript['segments']=[],speakers:Record<string,string>={};
   for(const track of tracks){const media=await this.backend.request('probe',{path:track.file,settings:configuration}) as MediaFile;this.trust(media,folder);const config={...configuration,outputDirectory:folder,diarize:diarize&&track.kind==='remote',namingTemplate:'{filename}_track',overwrite:true};const job:Job=this.queue.enqueue([media],config)[0];await this.wait(job.id);const transcript=await this.backend.request('transcript',{cacheKey:job.cacheKey}) as Transcript;detectedLanguage=transcript.language||detectedLanguage;
    for(const segment of transcript.segments){const speaker=track.kind==='mic'?'ME':'REMOTE_'+(segment.speaker||'UNKNOWN');speakers[speaker]=track.kind==='mic'?'Me':segment.speaker?transcript.speakers[segment.speaker]||segment.speaker:'Remote speaker';segments.push({...segment,speaker});}
   }
   segments.sort((a,b)=>a.start-b.start||a.end-b.end);const reviewFile=recording.videoPath&&fs.existsSync(recording.videoPath)?recording.videoPath:recording.path;const media=await this.backend.request('probe',{path:reviewFile,settings:configuration}) as MediaFile;this.trust(media,folder);const cacheKey=createHash('sha256').update(recording.id+':'+Date.now()).digest('hex'),transcript:Transcript={file:reviewFile,duration:recording.duration||media.duration,language:detectedLanguage,model:configuration.model,speakers,segments,settings:{}};
   await this.backend.request('saveTranscript',{cacheKey,transcript});const job:Job={id:randomUUID(),media,settings:{...configuration,outputDirectory:folder,overwrite:true},state:'Completed',stage:'complete',progress:1,message:'Merged microphone and remote tracks. Microphone speech is attributed to Me.',createdAt:Date.now(),endedAt:Date.now(),outputs:[],cacheKey};
   this.queue.jobs.push(job);this.queue.save();await this.index(job,transcript);await this.repo.save('transcripts',{...(await this.repo.get('transcripts',job.id))!,title:recording.title,profileId:recording.profileId,meetingId:recording.meetingId,recordingId:recording.id});
   await this.repo.save('recordings',{...(await this.repo.get('recordings',recording.id))!,transcriptionStatus:'completed',diarizationStatus:diarize?'completed':'not-started',transcriptId:job.id,jobId:job.id});
   if(recording.meetingId){const meeting=await this.repo.get('meetings',recording.meetingId);if(meeting)await this.repo.save('meetings',{...meeting,transcriptId:job.id});}
   await this.queue.action(job.id,'export',job.settings);
  }catch(error){await this.repo.save('recordings',{...(await this.repo.get('recordings',recording.id))!,transcriptionStatus:'failed',error:(error as Error).message,diarizationStatus:diarize?'failed':'not-started'});throw error;}finally{this.running.delete(recording.id);this.changed();}
 }
}
