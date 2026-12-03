import {it,expect} from 'vitest';
import {captionPages,timeCaptionPages} from '../../shared/captions';
it('preserves words across pages of at most two measured lines',()=>{
 const text='These caption words must all remain readable without any scrolling in a small overlay';
 const pages=captionPages(text,value=>value.length,16).map(page=>page.text);
 expect(pages.length).toBeGreaterThan(1);expect(pages.join(' ').replace(/\s+/g,' ')).toBe(text);
 for(const page of pages){expect(page.split('\n').length).toBeLessThanOrEqual(2);for(const line of page.split('\n'))expect(line.length).toBeLessThanOrEqual(16);}
});
it('splits long unspaced Unicode text and handles empty captions',()=>{
 const text='字幕'.repeat(30);const pages=captionPages(text,value=>Array.from(value).length*2,20).map(page=>page.text);
 expect(pages.join('').replaceAll('\n','')).toBe(text);for(const page of pages)for(const line of page.split('\n'))expect(Array.from(line).length).toBeLessThanOrEqual(10);
 expect(captionPages('  ',value=>value.length,20)).toEqual([]);
});

it('gives an uneven final page time proportional to its word count',()=>{
 const segment={start:0,end:10,text:'one two three four x'};
 const pages=captionPages(segment.text,value=>value.length,5);
 expect(timeCaptionPages(pages,segment,0)).toEqual([
  {text:'one\ntwo',start:0},{text:'three\nfour',start:4},{text:'x',start:8},
 ]);
});

it('uses aligned word starts and interpolates when some timings are absent',()=>{
 const segment={start:0,end:10,text:'One two, three four x',words:[
  {word:'one',start:0},{word:'two',start:1},{word:'three'},
  {word:'four',start:7},{word:'x',start:9.6},
 ]};
 const pages=captionPages(segment.text,value=>value.length,5);
 expect(timeCaptionPages(pages,segment,0).map(page=>page.start)).toEqual([0,4,9.6]);
 expect(timeCaptionPages(pages,{...segment,text:'One two, three four Y'},0).map(page=>page.start)).toEqual([0,4,8]);
});

it('excludes the speaker label from timing and locates pages inside long words',()=>{
 const segment={start:10,end:20,text:'12345678',words:[{word:'12345678',start:11,end:15}]};
 const prefix='Ann: ';
 const pages=captionPages(prefix+segment.text,value=>value.length,4);
 expect(timeCaptionPages(pages,segment,prefix.length)).toEqual([
  {text:'Ann:\n1234',start:10},{text:'5678',start:13},
 ]);
});
