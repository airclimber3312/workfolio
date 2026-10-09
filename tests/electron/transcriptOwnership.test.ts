import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect} from 'vitest';
import {WorkspaceDatabase} from '../../electron/infrastructure/database';
import {isolateTranscriptHistory} from '../../electron/features/transcription/ownership';
import {deleteTranscriptFiles} from '../../electron/features/transcription/deletion';
import {defaults,type Job} from '../../shared/schema';

it('forks legacy transcripts, processing stages and exports while retaining shared media and links',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-own-')),db=new WorkspaceDatabase(root),key='a'.repeat(64),file=path.join(root,'meeting.webm'),output=path.join(root,'meeting.srt');
 try{
  fs.writeFileSync(file,'media');fs.writeFileSync(output,'export');fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'aligned.json'),'{}');db.putTranscript(key,{file,segments:[{text:'Original'}]});
  const jobs=['one','two'].map(id=>({id,cacheKey:key,media:{path:file},outputs:[output],settings:defaults,tags:['team']} as Job));db.replace('jobs',jobs);db.replace('notes',[{id:'note',transcriptJobId:'one',body:'Retained'}]);
  const owned=isolateTranscriptHistory(root,db,jobs);expect(owned[0].cacheKey).not.toBe(owned[1].cacheKey);expect(owned[0].outputs[0]).not.toBe(owned[1].outputs[0]);expect(owned[0].media.path).toBe(owned[1].media.path);
  for(const job of owned){expect(job.cacheOwnerId).toBe(job.id);expect(fs.existsSync(path.join(root,'cache',job.cacheKey!,'aligned.json'))).toBe(true);expect(fs.readFileSync(job.outputs[0],'utf8')).toBe('export');expect(job.tags).toEqual(['team']);}
  expect(db.list<any>('notes')[0].transcriptJobId).toBe('one');db.putTranscript(owned[0].cacheKey!,{segments:[{text:'Edited only one'}]});expect((db.transcript(owned[1].cacheKey!) as any).segments[0].text).toBe('Original');
  expect(isolateTranscriptHistory(root,db,db.list('jobs'))).toEqual(owned);
  deleteTranscriptFiles(root,db,owned[0],owned,{deleteMedia:true,deleteTranscript:true});expect(fs.existsSync(file)).toBe(true);expect(db.transcript(owned[0].cacheKey!)).toBeUndefined();expect(db.transcript(owned[1].cacheKey!)).toBeTruthy();expect(fs.existsSync(owned[1].outputs[0])).toBe(true);
 }finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
});
