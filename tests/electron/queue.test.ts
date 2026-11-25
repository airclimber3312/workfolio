import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import { Queue } from '../../electron/features/transcription/queue';
import { defaults } from '../../shared/schema';
function setup(concurrency=1) {
  const sent: any[] = [];
  const backend = Object.assign(new EventEmitter(), {send: async (message: any) => {sent.push(message);}});
  const store = {jobs: () => [], saveJobs: vi.fn(), saveJob: vi.fn(), token: () => 'secret', database:{transcript:()=>({segments:[]})}};
  const settings = {...defaults,concurrency,outputDirectory:'F:\\output'};
  const notify = vi.fn();
  const queue = new Queue(store as any,backend as any,() => settings,notify);
  const media = {path:'F:\\input.wav',name:'input.wav',size:1,duration:2,mediaType:'audio',audioCodec:'pcm'};
  return {queue,backend,settings,media,sent,store,notify};
}
const tick = () => new Promise(resolve => setTimeout(resolve,0));
describe('job orchestration', () => {
  it('persists and publishes only the changed job during progress', async () => {
    const {queue,backend,settings,media,store,notify} = setup();
    const [job] = queue.enqueue([media,media],settings);
    await tick();
    store.saveJobs.mockClear();
    store.saveJob.mockClear();
    notify.mockClear();
    const progress = {type:'progress',jobId:job.id,stage:'transcription',progress:.3,message:'Transcribing audio'};
    backend.emit('event',progress);
    backend.emit('event',progress);
    expect(store.saveJobs).not.toHaveBeenCalled();
    expect(store.saveJob).toHaveBeenCalledExactlyOnceWith(job);
    expect(notify).toHaveBeenCalledExactlyOnceWith(queue.jobs,job);
  });
  it('serializes heavy jobs and advances after a terminal event', async () => {
    const {queue,backend,settings,media,sent} = setup();
    const jobs=queue.enqueue([media,{...media,path:'F:\\second.wav'}],settings);
    await tick(); expect(sent).toHaveLength(1); expect(jobs[1].state).toBe('Queued');
    backend.emit('event',{type:'complete',jobId:jobs[0].id,cacheKey:'a'.repeat(64),outputs:['F:\\output\\input.txt']});
    await tick(); expect(sent).toHaveLength(2); expect(jobs[0].state).toBe('Completed');
  });
  it('reuses cache for export and resets cache identity on a full retry', async () => {
    const {queue,backend,settings,media,sent} = setup();
    const [job]=queue.enqueue([media],settings); await tick();
    backend.emit('event',{type:'complete',jobId:job.id,cacheKey:'b'.repeat(64),outputs:[]});
    await queue.action(job.id,'export',{...settings,outputFormats:['json']}); await tick();
    expect(sent[1]).toMatchObject({type:'export',cacheKey:'b'.repeat(64)});
    backend.emit('event',{type:'error',jobId:job.id,message:'Export failed'});
    await queue.action(job.id,'retry',{...settings,model:'base'}); await tick();
    expect(sent[2].cacheKey).toMatch(/^[a-f0-9]{64}$/);expect(sent[2].cacheKey).not.toBe('b'.repeat(64));
  });
  it('waits for cancellation acknowledgement before starting another GPU job', async () => {
    const {queue,backend,settings,media,sent} = setup();
    const [one,two]=queue.enqueue([media,media],settings);await tick();
    await queue.action(one.id,'cancel');await tick();
    expect(two.state).toBe('Queued');expect(sent[1].type).toBe('cancel');
    backend.emit('event',{type:'cancelled',jobId:one.id});await tick();expect(sent[2].jobId).toBe(two.id);
  });
  it('exports a saved transcript while every transcription slot is in use', async () => {
    const {queue,backend,settings,media,sent} = setup();
    const [saved] = queue.enqueue([media],{...settings,diarize:true});
    await tick();
    backend.emit('event',{type:'complete',jobId:saved.id,outputs:[]});
    const [transcribing,waiting] = queue.enqueue([media,media],settings);
    await tick();
    backend.emit('event',{type:'progress',jobId:transcribing.id,stage:'transcription'});
    queue.exportTranscripts([saved.id],settings);
    await tick();
    expect(sent[2]).toMatchObject({type:'export',jobId:saved.id,token:undefined});
    expect(queue.get(saved.id).state).toBe('Exporting');
    expect(transcribing.state).toBe('Transcribing');
    expect(waiting.state).toBe('Queued');

    backend.emit('event',{type:'complete',jobId:transcribing.id,outputs:[]});
    await tick();
    expect(sent[3]).toMatchObject({type:'start',jobId:waiting.id});
    expect(queue.get(saved.id).state).toBe('Exporting');
    backend.emit('event',{type:'complete',jobId:saved.id,outputs:['out.txt']});
    expect(queue.get(saved.id)).toMatchObject({state:'Completed',message:'Files exported',outputs:['out.txt']});
  });
});

it('guards in-use media and preserves cached jobs when a recording moves',async()=>{
 const {queue,backend,settings,media,sent}=setup();const [job]=queue.enqueue([media],settings);await tick();expect(()=>queue.assertMediaMovable(media.path)).toThrow('finish');
 backend.emit('event',{type:'complete',jobId:job.id,cacheKey:'c'.repeat(64),outputs:[]});await tick();expect(()=>queue.assertMediaMovable(media.path)).not.toThrow();
 const renamed='F:\\renamed.wav';queue.relocateMedia(media.path,renamed);expect(job.media.path).toBe(renamed);expect(queue.get(job.id).cacheKey).toBe('c'.repeat(64));await queue.action(job.id,'retry');await tick();expect(sent.at(-1).inputFile).toBe(renamed);
});

it('copies recording tags into jobs and persists edits independently of retry state',async()=>{
 const {queue,backend,settings,media}=setup();const tags=['Work'];const [job]=queue.enqueue([media],settings,tags);tags.push('other');expect(job.tags).toEqual(['work']);
 queue.setTags(job.id,['Interview','interview']);expect(queue.get(job.id).tags).toEqual(['interview']);expect(()=>queue.setTags(job.id,['bad tag'])).toThrow();expect(job.tags).toEqual(['interview']);
 await tick();backend.emit('event',{type:'complete',jobId:job.id,cacheKey:'d'.repeat(64),outputs:[]});await queue.action(job.id,'retry');expect(job.tags).toEqual(['interview']);
});

it('manual export validates formats before changing a job and does not enable future automatic export',async()=>{
 const {queue,backend,settings,media}=setup();const [job]=queue.enqueue([media],settings);await tick();backend.emit('event',{type:'complete',jobId:job.id,cacheKey:'e'.repeat(64),outputs:[]});const original=structuredClone(job.settings);
 await expect(queue.action(job.id,'export',{...settings,outputFormats:[]})).rejects.toThrow('at least one');expect(job.settings).toEqual(original);
 await queue.action(job.id,'export',{...settings,exportAfterTranscription:true,outputFormats:['json']});expect(job.settings.outputFormats).toEqual(['json']);expect(job.settings.exportAfterTranscription).toBe(false);
});

it('allocates independent transcript identities and media objects for repeated input',async()=>{
 const {queue,settings,media,sent}=setup(2);const [one,two]=queue.enqueue([media,media],settings);await tick();expect(one.id).not.toBe(two.id);expect(one.cacheKey).not.toBe(two.cacheKey);expect(one.cacheOwnerId).toBe(one.id);expect(two.cacheOwnerId).toBe(two.id);expect(one.media.path).toBe(two.media.path);expect(one.media).not.toBe(two.media);expect(sent.map(m=>m.cacheKey)).toEqual([one.cacheKey,two.cacheKey]);
});

it('keeps retry stages within one job when unchanged and replaces them after source content changes',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-retry-'));
 try{const {queue,backend,settings,media}=setup();const file=path.join(root,'source.wav');fs.writeFileSync(file,'first');const [job]=queue.enqueue([{...media,path:file}],settings);await tick();const key=job.cacheKey;backend.emit('event',{type:'complete',jobId:job.id,outputs:[]});await queue.action(job.id,'retry');expect(job.cacheKey).toBe(key);await tick();backend.emit('event',{type:'complete',jobId:job.id,outputs:[]});fs.writeFileSync(file,'replacement audio');await queue.action(job.id,'retry');expect(job.cacheKey).not.toBe(key);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

it('keeps the saved transcript revision stable across export states and failures',async()=>{
 const {queue,backend,settings,media}=setup();const [job]=queue.enqueue([media],settings);await tick();
 backend.emit('event',{type:'complete',jobId:job.id,outputs:[]});const revision=job.transcriptCompletedAt;expect(revision).toBeDefined();
 await queue.action(job.id,'export',{...settings,outputFormats:['txt','srt','json']});expect(job.transcriptCompletedAt).toBe(revision);await tick();
 backend.emit('event',{type:'progress',jobId:job.id,stage:'exporting',progress:.5});expect(job.state).toBe('Exporting');expect(job.transcriptCompletedAt).toBe(revision);
 backend.emit('event',{type:'error',jobId:job.id,message:'Destination is read-only'});expect(job.state).toBe('Failed');expect(job.transcriptCompletedAt).toBe(revision);
 await queue.action(job.id,'export',settings);await tick();backend.emit('event',{type:'complete',jobId:job.id,outputs:['out.txt']});expect(job.transcriptCompletedAt).toBe(revision);
});

it('relinks one transcript source without changing other histories sharing the original media',async()=>{
 const {queue,backend,settings,media}=setup(2);const [one,two]=queue.enqueue([media,media],settings);await tick();
 for(const job of [one,two])backend.emit('event',{type:'complete',jobId:job.id,outputs:[]});
 const identity=one.cacheKey;queue.relinkMedia(one.id,{...media,path:'F:\\moved.wav',name:'moved.wav'});
 expect(queue.get(one.id).media.path).toBe('F:\\moved.wav');expect(queue.get(one.id).cacheKey).toBe(identity);expect(queue.get(two.id).media.path).toBe(media.path);expect(queue.get(two.id).id).toBe(two.id);
});

it('rejects admission on database failure without starting an unsaved job',async()=>{
 const {queue,store,backend,settings,media,sent}=setup();store.saveJobs.mockImplementation(()=>{throw new Error('Disk full');});expect(()=>queue.enqueue([media],settings)).toThrow('Disk full');await tick();expect(queue.jobs).toHaveLength(0);expect(sent).toHaveLength(0);
});
it('rejects failed tag saves and restores failed export admission',async()=>{
 const {queue,store,backend,settings,media,sent}=setup();const [job]=queue.enqueue([media],settings,['work']);await tick();backend.emit('event',{type:'complete',jobId:job.id,cacheKey:'f'.repeat(64),outputs:[]});store.saveJobs.mockImplementation(()=>{throw new Error('Disk full');});expect(()=>queue.setTags(job.id,['new'])).toThrow('Disk full');expect(job.tags).toEqual(['work']);const count=sent.length;await expect(queue.action(job.id,'export',settings)).rejects.toThrow('Disk full');expect(job.state).toBe('Completed');expect(sent).toHaveLength(count);
});

it('applies speaker counts to only their selected files and keeps bulk export admission atomic',async()=>{
 const {queue,backend,settings,media,sent}=setup(2);
 const second={...media,path:'F:\\second.wav',name:'second.wav'};
 const [one,two]=queue.enqueue([media,second],settings,[],{[media.path]:3});
 await tick();
 expect(sent[0].settings).toMatchObject({diarize:true,exactSpeakers:3});
 expect(sent[1].settings).toMatchObject({diarize:false,exactSpeakers:null});
 backend.emit('event',{type:'complete',jobId:one.id,outputs:[]});
 expect(()=>queue.exportTranscripts([one.id,two.id],settings)).toThrow('finish');
 expect(queue.get(one.id).state).toBe('Completed');
 backend.emit('event',{type:'complete',jobId:two.id,outputs:[]});
 queue.exportTranscripts([one.id,two.id],{...settings,outputFormats:['json'],overwrite:true});
 await tick();
 expect(sent.slice(2).map(item=>item.jobId)).toEqual([one.id]);
 expect(queue.get(two.id)).toMatchObject({state:'Queued',message:'Waiting to export'});
 backend.emit('event',{type:'complete',jobId:one.id,outputs:[]});
 await tick();
 expect(sent.slice(2).map(item=>[item.jobId,item.type,item.settings.outputFormats,item.settings.overwrite])).toEqual([
  [one.id,'export',['json'],false],[two.id,'export',['json'],false]
 ]);
});
