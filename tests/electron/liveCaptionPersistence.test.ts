import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect,vi} from 'vitest';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {registerWorkspace} from '../../electron/features/recordings/register';
import {defaults} from '../../shared/schema';
import {exportLiveCaption} from '../../electron/features/recordings/transcript';

vi.mock('electron',()=>({shell:{},dialog:{}}));
vi.mock('../../electron/features/capture/register',()=>({registerCapture:()=>({attach:()=>{},bridge:{shutdown:()=>{}}})}));
vi.mock('../../electron/features/notes/register',()=>({registerNotes:()=>{}}));

it('saves final streaming captions only in SQLite and retains them after media deletion and restart',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-live-db-'));
 let db=new WorkspaceDatabase(root);
 try{
  const handlers=new Map<string,Function>(),register=(channel:string,fn:Function)=>handlers.set(channel,fn);
  const config={...defaults,recordingDirectory:root,recordingNotesPrompt:'Highlight decisions and owners.'};
  const streaming={request:async(type:string)=>type==='liveStart'?{provider:'test streaming'}:{segments:[{start:0,end:1,text:'Private saved speech'}]}};
  const connect=()=>registerWorkspace(register,root,db,{} as any,()=>config,()=>undefined,async()=>{},streaming as any,{} as any);
  const notesRequest=vi.fn(async()=>({text:'Generated meeting notes'}));
  registerWorkspace(register,root,db,{} as any,()=>config,()=>undefined,async()=>{},streaming as any,{request:notesRequest} as any);
  const r=await handlers.get('recording:begin')!({name:'Meeting',screen:false,microphone:true,systemAudio:false,sourceAudio:false,transcribe:true,notes:true});
  handlers.get('recording:append')!(r.id,new Uint8Array([1,2,3]));
  await handlers.get('recording:finish')!(r.id);
  expect(notesRequest).toHaveBeenCalledWith('makeNotes',expect.objectContaining({instruction:'Highlight decisions and owners.'}));
  expect(fs.existsSync(r.path.replace('.webm','.transcript.txt'))).toBe(false);
  expect(db.list<any>('recordings')[0].segments[0].text).toBe('Private saved speech');
  handlers.get('recording:tags')!(r.id,['work']);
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
  handlers.get('recordings:delete')!([a.id],{deleteMedia:false,deleteTranscript:true});
  expect(fs.existsSync(a.path)).toBe(true);expect(handlers.get('recordings')!()).toHaveLength(1);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
