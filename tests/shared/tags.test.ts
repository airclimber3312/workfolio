import {describe,it,expect} from 'vitest';
import {tagsSchema,matchesTaggedSearch} from '../../shared/tags';
import {isAtCaptionBottom} from '../../renderer/src/features/recordings/captionFollow';
import {jobHistory} from '../../renderer/src/features/transcription/jobHistory';
import {defaults,type Job} from '../../shared/schema';

describe('tags and history search',()=>{
 it('normalizes, deduplicates and accepts non-English tags',()=>expect(tagsSchema.parse([' Work ','work','회의','team-1'])).toEqual(['work','회의','team-1']));
 it('rejects oversized lists, control characters and ambiguous tags',()=>{
  for(const tags of [['two words'],['bad\nvalue'],['#work'],['x'.repeat(49)],Array(31).fill('tag')])expect(tagsSchema.safeParse(tags).success).toBe(false);
 });
 it('combines text search with exact case-insensitive tag filters',()=>{
  expect(matchesTaggedSearch('meeting #WORK',['Meeting notes'],['work'])).toBe(true);
  expect(matchesTaggedSearch('#work',['Work meeting'],['workshop'])).toBe(false);
  expect(matchesTaggedSearch('tag:work #team',['Meeting'],['work','team'])).toBe(true);
  expect(matchesTaggedSearch('work',['Meeting'],['workshop'])).toBe(true);
  expect(matchesTaggedSearch('#work',['Meeting'])).toBe(false);
 });
 it('filters old untagged jobs and tagged jobs together without changing pagination',()=>{
  const job={id:'1',media:{name:'Review',path:'Review.wav'},settings:defaults,state:'Completed',createdAt:1,tags:['work']} as Job;
  expect(jobHistory([job,{...job,id:'2',tags:undefined}],{query:'#work',filter:'all',sort:'recent',page:8,size:20})).toMatchObject({items:[job],total:1,page:1});
 });
});

it('caption following tolerates the bottom edge but pauses when reading earlier speech',()=>{
 expect(isAtCaptionBottom({scrollHeight:1000,clientHeight:400,scrollTop:600})).toBe(true);
 expect(isAtCaptionBottom({scrollHeight:1000,clientHeight:400,scrollTop:580})).toBe(true);
 expect(isAtCaptionBottom({scrollHeight:1000,clientHeight:400,scrollTop:300})).toBe(false);
 expect(isAtCaptionBottom({scrollHeight:300,clientHeight:400,scrollTop:0})).toBe(true);
});
