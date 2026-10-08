import fs from 'node:fs';
import path from 'node:path';
import type {Recording} from '../../../shared/workspace';

export function sourceTitle(name:string):string {
  return name.replace(/\.(webm|mp4|mov|mkv|avi|mp3|wav|m4a|flac|ogg)$/i,'').replace(/-[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/i,'');
}
export function availableNoteSources(root:string,recordings:Recording[]):{id:string;title:string}[] {
  const identity=(file:string)=>process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file);
  const sources:{id:string;title:string}[]=[],seen=new Set<string>();
  for(const r of recordings)if(r.segments.some(s=>s.text.trim())){sources.push({id:r.id,title:r.name});seen.add(identity(r.path));}
  let jobs:{id:string;cacheKey?:string;media:{path:string;name:string;mediaType:string}}[]=[];
  try{jobs=JSON.parse(fs.readFileSync(path.join(root,'jobs.json'),'utf8'));}catch{}
  for(const job of jobs){
    if(!job.media||!['video','audio'].includes(job.media.mediaType)||!job.cacheKey||!/^[a-f0-9]{64}$/.test(job.cacheKey)||seen.has(identity(job.media.path)))continue;
    try{
      const transcript=JSON.parse(fs.readFileSync(path.join(root,'cache',job.cacheKey,'final.json'),'utf8'));
      if(!Array.isArray(transcript.segments)||!transcript.segments.some((s:{text?:string})=>typeof s.text==='string'&&s.text.trim()))continue;
      sources.push({id:'job:'+job.id,title:sourceTitle(job.media.name)});seen.add(identity(job.media.path));
    }catch{}
  }
  return sources;
}
