import type { Transcript } from './schema';

interface CaptionPage {
 text: string;
 offset: number;
}

/** Fit pages to two measured lines and retain their offsets in the original cue. */
export function captionPages(text:string,measure:(text:string)=>number,width:number):CaptionPage[]{
 const lines:CaptionPage[]=[];
 let line='', offset=0;
 const pushLine=()=>{lines.push({text:line,offset});line='';};
 for(const match of text.matchAll(/\S+/gu)){
  const word=match[0], start=match.index;
  if(line&&measure(line+' '+word)<=width){line+=' '+word;continue;}
  if(line)pushLine();
  if(measure(word)<=width){line=word;offset=start;continue;}
  let index=start;
  for(const character of word){
   if(line&&measure(line+character)>width)pushLine();
   if(!line)offset=index;
   line+=character;
   index+=character.length;
  }
 }
 if(line)pushLine();
 const pages:CaptionPage[]=[];
 for(let index=0;index<lines.length;index+=2){
  pages.push({text:lines.slice(index,index+2).map(line=>line.text).join('\n'),offset:lines[index].offset});
 }
 return pages;
}

export interface TimedCaptionPage {text:string;start:number}

export function timeCaptionPages(pages:CaptionPage[],segment:Transcript['segments'][number],prefixLength:number):TimedCaptionPage[]{
 const words=[...segment.text.matchAll(/\S+/gu)];
 if(pages.length<=1||!words.length)return pages.map(({text})=>({text,start:segment.start}));

 // Transcript edits can leave old alignment data behind. Only use matching words.
 const normalize=(word:string)=>word.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu,'');
 const aligned=segment.words?.length===words.length&&segment.words.every((word,index)=>
  typeof word.word==='string'&&normalize(word.word.trim())===normalize(words[index][0]))
  ? segment.words : [];
 const anchors=[{word:0,time:segment.start}];
 for(const [index,{start}] of aligned.entries()){
  if(typeof start==='number'&&start>=anchors[anchors.length-1].time&&start<segment.end){
   anchors.push({word:index,time:start});
  }
 }
 anchors.push({word:words.length,time:segment.end});

 let wordIndex=0,anchorIndex=0;
 return pages.map(({text,offset},pageIndex)=>{
  const spokenOffset=offset-prefixLength;
  if(pageIndex===0||spokenOffset<0)return {text,start:segment.start};
  while(wordIndex+1<words.length&&words[wordIndex+1].index<=spokenOffset)wordIndex++;
  const word=words[wordIndex];
  const fraction=Math.min(1,Math.max(0,(spokenOffset-word.index)/word[0].length));
  const position=wordIndex+fraction;
  while(anchorIndex+1<anchors.length&&anchors[anchorIndex+1].word<=position)anchorIndex++;
  const before=anchors[anchorIndex],after=anchors[anchorIndex+1];
  const wordEnd=aligned[wordIndex]?.end;
  const end=before.word===wordIndex&&aligned[wordIndex]?.start===before.time&&typeof wordEnd==='number'&&wordEnd>=before.time
   ? Math.min(wordEnd,after?.time??segment.end) : undefined;
  const start=end!==undefined?before.time+(end-before.time)*fraction
   : after?before.time+(after.time-before.time)*(position-before.word)/(after.word-before.word):before.time;
  return {text,start};
 });
}
