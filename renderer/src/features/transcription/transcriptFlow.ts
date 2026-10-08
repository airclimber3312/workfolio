import type { Transcript } from '../../../../shared/schema';
export interface IndexedSegment {segment:Transcript['segments'][number];index:number}
// Preserve every timestamp and segment while grouping by natural reading breaks.
export function transcriptParagraphs(segments:IndexedSegment[]):IndexedSegment[][]{
 const paragraphs:IndexedSegment[][]=[];let count=0;
 for(const item of segments){const previous=paragraphs.at(-1)?.at(-1)?.segment;
  if(!previous||previous.speaker!==item.segment.speaker||item.segment.start-previous.end>2.5||(count>600&&/[.!?]$/.test(previous.text.trim()))){paragraphs.push([]);count=0;}
  paragraphs[paragraphs.length-1].push(item);count+=item.segment.text.length;
 }return paragraphs;
}
