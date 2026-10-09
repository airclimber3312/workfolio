import {it,expect} from 'vitest';
import {captionPages} from '../../shared/captions';
it('preserves words across pages of at most two measured lines',()=>{
 const text='These caption words must all remain readable without any scrolling in a small overlay';
 const pages=captionPages(text,value=>value.length,16);
 expect(pages.length).toBeGreaterThan(1);expect(pages.join(' ').replace(/\s+/g,' ')).toBe(text);
 for(const page of pages){expect(page.split('\n').length).toBeLessThanOrEqual(2);for(const line of page.split('\n'))expect(line.length).toBeLessThanOrEqual(16);}
});
it('splits long unspaced Unicode text and handles empty captions',()=>{
 const text='字幕'.repeat(30);const pages=captionPages(text,value=>Array.from(value).length*2,20);
 expect(pages.join('').replaceAll('\n','')).toBe(text);for(const page of pages)for(const line of page.split('\n'))expect(Array.from(line).length).toBeLessThanOrEqual(10);
 expect(captionPages('  ',value=>value.length,20)).toEqual([]);
});
