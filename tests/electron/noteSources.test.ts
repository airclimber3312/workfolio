import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,it,expect} from 'vitest';
import {availableNoteSources,sourceTitle} from '../../electron/features/notes/sources';
import type {Recording} from '../../shared/workspace';

describe('assistant media sources',()=>{
 it('includes only actual transcripts, keeps each transcript source distinct, and cleans historical filenames',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-sources-'));
  try{
   const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
   const media=(name:string)=>({path:path.join(root,name),name,mediaType:'video'});
   const old='Kinaxis-27beSe04-98dc-4e85-90b3-df60e78beb99.webm';
   const jobs=[{id:'duplicate',cacheKey:a,media:media('recorded.webm')},{id:'uploaded',cacheKey:b,media:media(old)},{id:'partial',cacheKey:c,media:media('unfinished.mp4')},{id:'unsafe',cacheKey:'../outside',media:media('bad.mp4')}];
   fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));
   for(const key of [a,b,c]){fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({segments:key===c?[]:[{text:'speech'}]}));}
   const recordings=[{id:'recording',name:'Recorded meeting',path:path.join(root,'recorded.webm'),segments:[{text:'speech'}]},{id:'silent',name:'Silent',path:path.join(root,'silent.webm'),segments:[]} ] as Recording[];
   expect(availableNoteSources(recordings,jobs,key=>JSON.parse(fs.readFileSync(path.join(root,'cache',key,'final.json'),'utf8')))).toEqual([{id:'recording',title:'Recorded meeting (live captions)'},{id:'job:duplicate',title:'recorded (transcript uplicate)'},{id:'job:uploaded',title:'Kinaxis (transcript uploaded)'}]);
   expect(sourceTitle('My-project-daily-Z.mp4')).toBe('My-project-daily-Z');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});
