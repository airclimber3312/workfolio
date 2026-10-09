import type {LiveSegment} from '../../../shared/workspace';

const timestamp=(seconds:number)=>{const ms=Math.max(0,Math.round(seconds*1000));return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;};
export function exportLiveCaption(segments:LiveSegment[],format:'txt'|'srt'|'json'):string{
 if(format==='json')return JSON.stringify({segments},null,2)+'\n';
 if(format==='srt')return segments.map((s,i)=>`${i+1}\n${timestamp(s.start)} --> ${timestamp(Math.max(s.end,s.start+0.001))}\n${s.text}\n`).join('\n');
 return segments.map(s=>`(${Math.floor(s.start/60)}:${String(Math.floor(s.start%60)).padStart(2,'0')}) ${s.text}`).join(' ')+'\n';
}
