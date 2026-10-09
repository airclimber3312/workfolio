import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect} from 'vitest';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {deleteTranscriptFiles,planTranscriptDeletion,retainTranscriptHistory} from '../../electron/features/transcription/deletion';
import {defaults,type Job} from '../../shared/schema';

function fixture(run:(root:string,db:WorkspaceDatabase,job:Job)=>void){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-delete-')),db=new WorkspaceDatabase(root),key='a'.repeat(64);
 const media=path.join(root,'input.webm'),output=path.join(root,'output.srt');fs.writeFileSync(media,'media');fs.writeFileSync(output,'export');fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'aligned.json'),'{}');db.putTranscript(key,{segments:[{text:'Stored'}]});
 const job={id:'one',media:{path:media},outputs:[output],cacheKey:key,settings:defaults} as Job;
 try{run(root,db,job);}finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
}
it('history-only deletion preserves original media, exports and cached transcript',()=>fixture((root,db,job)=>{
 deleteTranscriptFiles(root,db,job,[job],{deleteMedia:false,deleteTranscript:false});expect(fs.existsSync(job.media.path)).toBe(true);expect(fs.existsSync(job.outputs[0])).toBe(true);expect(db.transcript(job.cacheKey!)).toBeTruthy();
 expect(retainTranscriptHistory(db,job,{deleteMedia:false,deleteTranscript:false})).toBe(true);
}));
it('deletes transcript data and exports independently of original media',()=>fixture((root,db,job)=>{
 deleteTranscriptFiles(root,db,job,[job],{deleteMedia:false,deleteTranscript:true});expect(fs.existsSync(job.media.path)).toBe(true);expect(fs.existsSync(job.outputs[0])).toBe(false);expect(db.transcript(job.cacheKey!)).toBeUndefined();expect(fs.existsSync(path.join(root,'cache',job.cacheKey!))).toBe(false);
}));
it('preflights shared files before deleting anything',()=>fixture((root,db,job)=>{
 expect(()=>deleteTranscriptFiles(root,db,job,[job,{...job,id:'two'}],{deleteMedia:true,deleteTranscript:true})).toThrow('Another job');expect(fs.existsSync(job.media.path)).toBe(true);expect(fs.existsSync(job.outputs[0])).toBe(true);expect(db.transcript(job.cacheKey!)).toBeTruthy();
}));
it('deletes media independently and rejects unsafe output paths',()=>fixture((root,db,job)=>{
 expect(()=>deleteTranscriptFiles(root,db,{...job,outputs:[root]},[job],{deleteMedia:true,deleteTranscript:true})).toThrow('Invalid registered');expect(fs.existsSync(job.media.path)).toBe(true);
 deleteTranscriptFiles(root,db,job,[job],{deleteMedia:true,deleteTranscript:false});expect(fs.existsSync(job.media.path)).toBe(false);expect(fs.existsSync(job.outputs[0])).toBe(true);expect(db.transcript(job.cacheKey!)).toBeTruthy();
 expect(retainTranscriptHistory(db,job,{deleteMedia:true,deleteTranscript:false})).toBe(true);
}));
it('batch preflight does not mutate an earlier valid job when a later file is unsafe',()=>fixture((root,db,job)=>{
 const execute=planTranscriptDeletion(root,db,job,[job],{deleteMedia:true,deleteTranscript:true});
 expect(()=>planTranscriptDeletion(root,db,{...job,id:'bad',outputs:[root]},[{...job,id:'bad'}],{deleteMedia:true,deleteTranscript:true})).toThrow();
 expect(fs.existsSync(job.media.path)).toBe(true);expect(db.transcript(job.cacheKey!)).toBeTruthy();
 execute();expect(retainTranscriptHistory(db,job,{deleteMedia:true,deleteTranscript:true})).toBe(false);
}));

it('rejects linked cache content before deleting registered exports or source files',()=>fixture((root,db,job)=>{
 const content=path.join(root,'other');fs.mkdirSync(content);fs.writeFileSync(path.join(content,'keep.txt'),'retained');fs.symlinkSync(content,path.join(root,'cache',job.cacheKey!,'linked'),'junction');
 expect(()=>deleteTranscriptFiles(root,db,job,[job],{deleteMedia:true,deleteTranscript:true})).toThrow('Linked cache');expect(fs.existsSync(job.media.path)).toBe(true);expect(fs.existsSync(job.outputs[0])).toBe(true);expect(fs.existsSync(path.join(content,'keep.txt'))).toBe(true);
}));
