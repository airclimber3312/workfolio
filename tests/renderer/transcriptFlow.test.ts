import { describe, expect, it } from 'vitest';
import { transcriptParagraphs } from '../../renderer/src/features/transcription/transcriptFlow';
describe('Readable transcript flow',()=>{
 it('keeps consecutive segments together with every timestamp intact',()=>{const segments=[{start:0,end:2,text:'Hello.'},{start:2,end:4,text:'Let us discuss this.'},{start:4,end:6,text:'First the timeline.'}].map((segment,index)=>({segment,index}));const paragraphs=transcriptParagraphs(segments);expect(paragraphs).toHaveLength(1);expect(paragraphs.flat()).toEqual(segments);});
 it('breaks only for a speaker change or a natural pause',()=>{const segments=[{start:0,end:2,text:'Hello',speaker:'A'},{start:2,end:4,text:'Reply',speaker:'B'},{start:8,end:10,text:'New thought',speaker:'B'}].map((segment,index)=>({segment,index}));expect(transcriptParagraphs(segments)).toHaveLength(3);});
});
