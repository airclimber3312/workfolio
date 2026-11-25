import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect,vi} from 'vitest';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {dialog} from 'electron';
import {registerWorkspace} from '../../electron/features/recordings/register';
import {defaults} from '../../shared/schema';
import type {Note} from '../../shared/workspace';
import {exportLiveCaption} from '../../electron/features/recordings/transcript';

vi.mock('electron',()=>({shell:{},dialog:{showSaveDialog:vi.fn()}}));
vi.mock('../../electron/features/capture/register',()=>({registerCapture:()=>({attach:()=>{},bridge:{shutdown:()=>{}}})}));
vi.mock('../../electron/features/notes/register',()=>({registerNotes:()=>{}}));

it('persists independent pause clocks, validates changes, and finalizes a recording stopped while paused',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-pause-')),db=new WorkspaceDatabase(root);
 const clock=vi.spyOn(Date,'now');
 try{
  const handlers=new Map<string,Function>();
  const workspace=registerWorkspace((channel,fn)=>handlers.set(channel,fn),root,db,{} as any,()=>({...defaults,recordingDirectory:root}),()=>undefined,async()=>{},{} as any,{} as any);
  const options={name:'Pause test',screen:false,microphone:true,systemAudio:false,transcribe:false,notes:false};
  clock.mockReturnValue(1000);const a=await handlers.get('recording:begin')!(options),b=await handlers.get('recording:begin')!(options);
  const pause=handlers.get('recording:paused')!;
  clock.mockReturnValue(2000);pause(a.id,true);expect(db.list<any>('recordings').find(r=>r.id===a.id).pausedAt).toBe(2000);
  clock.mockReturnValue(3000);pause(a.id,true);expect(a.pausedAt).toBe(2000);expect(b.pausedAt).toBeUndefined();
  expect(()=>pause(a.id,'true')).toThrow();expect(()=>pause('invalid',true)).toThrow();
  clock.mockReturnValue(5000);pause(a.id,false);pause(a.id,false);expect(a.pausedDuration).toBe(3000);
  clock.mockReturnValue(6000);pause(a.id,true);clock.mockReturnValue(9000);await handlers.get('recording:finish')!(a.id);
  expect(a.pausedAt).toBeUndefined();expect(a.pausedDuration).toBe(6000);expect(a.endedAt-a.createdAt-a.pausedDuration).toBe(2000);
  expect(()=>pause(a.id,false)).toThrow('no longer active');
  pause(b.id,true);clock.mockReturnValue(10000);workspace.shutdown();
  const interrupted=db.list<any>('recordings').find(r=>r.id===b.id);expect(interrupted.status).toBe('interrupted');expect(interrupted.pausedAt).toBeUndefined();expect(interrupted.endedAt).toBe(9000);
 }finally{clock.mockRestore();db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it('exports and transcribes a saved recording while AI notes are pending, then retains captions after deletion and restart',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-live-db-'));
 let db=new WorkspaceDatabase(root);
 try{
  const handlers=new Map<string,Function>(),register=(channel:string,fn:Function)=>handlers.set(channel,fn);
  const config={...defaults,recordingDirectory:root,recordingNotesPrompt:'Highlight decisions and owners.'};
  const streaming={request:async(type:string)=>type==='liveStart'?{provider:'test streaming'}:{segments:[{start:0,end:1,text:'Private saved speech'}]}};
  const connect=()=>registerWorkspace(register,root,db,{} as any,()=>config,()=>undefined,async()=>{},streaming as any,{} as any);
  let finishNote!:(result:{text:string})=>void;
  const generation=new Promise<{text:string}>(resolve=>{finishNote=resolve;});
  const notesRequest=vi.fn(()=>generation);
  const enqueue=vi.fn(async()=>{});
  registerWorkspace(register,root,db,{} as any,()=>config,()=>undefined,enqueue,streaming as any,{request:notesRequest} as any);
  const r=await handlers.get('recording:begin')!({name:'Meeting',screen:false,microphone:true,systemAudio:false,sourceAudio:false,transcribe:true,notes:true});
  handlers.get('recording:tags')!(r.id,['work']);
  handlers.get('recording:append')!(r.id,new Uint8Array([1,2,3]));
  const saved=await handlers.get('recording:finish')!(r.id);
  expect(saved).toMatchObject({status:'completed',notesPending:true});
  expect(notesRequest).toHaveBeenCalledWith('makeNotes',expect.objectContaining({instruction:expect.stringContaining('Highlight decisions and owners.')}));
  expect(fs.existsSync(r.path.replace('.webm','.transcript.txt'))).toBe(false);
  expect(db.list<any>('recordings')[0].segments[0].text).toBe('Private saved speech');
  expect(db.list('notes')).toHaveLength(0);
  const output=path.join(root,'export.txt');
  vi.mocked(dialog.showSaveDialog).mockResolvedValue({canceled:false,filePath:output});
  expect(await handlers.get('recording:export')!(r.id,'txt')).toBe(output);
  expect(fs.readFileSync(output,'utf8')).toContain('Private saved speech');
  await handlers.get('recording:transcribe')!(r.id);
  expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({id:r.id}),false,undefined);
  finishNote({text:'Generated meeting notes'});
  await vi.waitFor(()=>expect(handlers.get('recordings')!()[0].notesPending).toBe(false));
  expect(db.list<Note>('notes')[0].tags).toEqual(['work']);
  handlers.get('recordings:delete')!([r.id],{deleteMedia:true,deleteTranscript:false});
  expect(fs.existsSync(r.path)).toBe(false);
  db.close();db=new WorkspaceDatabase(root);connect();
  const kept=handlers.get('recordings')!()[0];
  expect(kept.mediaDeleted).toBe(true);expect(kept.tags).toEqual(['work']);expect(kept.segments[0].text).toBe('Private saved speech');
  expect(exportLiveCaption(kept.segments,'txt')).toContain('Private saved speech');
  expect(exportLiveCaption(kept.segments,'srt')).toContain('00:00:00,000 --> 00:00:01,000');
  expect(JSON.parse(exportLiveCaption(kept.segments,'json')).segments).toEqual(kept.segments);
  handlers.get('recordings:delete')!([r.id],{deleteMedia:false,deleteTranscript:true});
  expect(db.list('recordings')).toEqual([]);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});

it('preflights a recording batch and keeps unselected media when deleting captions',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-live-delete-')),db=new WorkspaceDatabase(root);
 try{
  const handlers=new Map<string,Function>();
  registerWorkspace((channel,fn)=>handlers.set(channel,fn),root,db,{} as any,()=>({...defaults,recordingDirectory:root}),()=>undefined,async()=>{},{request:async()=>({segments:[]})} as any,{} as any);
  const options={name:'Meeting',screen:false,microphone:true,systemAudio:false,sourceAudio:false,transcribe:false,notes:false};
  const a=await handlers.get('recording:begin')!(options),b=await handlers.get('recording:begin')!({...options,name:'Other'});
  await handlers.get('recording:finish')!(a.id);
  expect(()=>handlers.get('recordings:delete')!([a.id,b.id],{deleteMedia:true,deleteTranscript:true})).toThrow('Stop selected');
  expect(fs.existsSync(a.path)).toBe(true);
  await handlers.get('recording:finish')!(b.id);
  handlers.get('recordings:delete')!([b.id],{deleteMedia:false,deleteTranscript:false});
  expect(handlers.get('recordings')!()).toHaveLength(2);
  handlers.get('recordings:delete')!([b.id],{deleteMedia:true,deleteTranscript:false});
  expect(fs.existsSync(b.path)).toBe(false);
  expect(db.list<any>('recordings').find(recording=>recording.id===b.id)?.mediaDeleted).toBe(true);
  handlers.get('recordings:delete')!([a.id],{deleteMedia:false,deleteTranscript:true});
  expect(fs.existsSync(a.path)).toBe(true);expect(handlers.get('recordings')!()).toHaveLength(1);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
