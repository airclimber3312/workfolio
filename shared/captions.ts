/** Fit caption pages to two measured lines, including words without spaces. */
export function captionPages(text:string,measure:(text:string)=>number,width:number):string[]{
 const lines:string[]=[];let line='';
 for(const word of text.trim().split(/\s+/).filter(Boolean)){
  const candidate=line?line+' '+word:word;
  if(measure(candidate)<=width){line=candidate;continue;}
  if(line){lines.push(line);line='';}
  for(const character of word){
   if(line&&measure(line+character)>width){lines.push(line);line='';}
   line+=character;
  }
 }
 if(line)lines.push(line);
 const pages:string[]=[];for(let index=0;index<lines.length;index+=2)pages.push(lines.slice(index,index+2).join('\n'));
 return pages;
}
