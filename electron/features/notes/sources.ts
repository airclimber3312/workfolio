import type {Recording} from '../../../shared/workspace';

export function sourceTitle(name:string):string {
  return name.replace(/\.(webm|mp4|mov|mkv|avi|mp3|wav|m4a|flac|ogg)$/i,'').replace(/-[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/i,'');
}
export function availableNoteSources(recordings:Recording[],jobs:{id:string;title?:string;cacheKey?:string;media:{path:string;name:string;mediaType:string}}[],readTranscript:(key:string)=>any):{id:string;title:string}[] {
  const sources:{id:string;title:string}[]=[];
  for(const r of recordings)if(r.segments.some(s=>s.text.trim())){sources.push({id:r.id,title:r.name+' (live captions)'});}
  for(const job of jobs){
    if(!job.media||!['video','audio'].includes(job.media.mediaType)||!job.cacheKey||!/^[a-f0-9]{64}$/.test(job.cacheKey))continue;
    try{
      const transcript=readTranscript(job.cacheKey);
      if(!Array.isArray(transcript.segments)||!transcript.segments.some((s:{text?:string})=>typeof s.text==='string'&&s.text.trim()))continue;
      sources.push({id:'job:'+job.id,title:sourceTitle((job.title||job.media.name))+' (transcript '+job.id.slice(-8)+')'});
    }catch{}
  }
  return sources;
}
