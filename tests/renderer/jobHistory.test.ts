import {describe,it,expect} from 'vitest';
import {defaults,type Job} from '../../shared/schema';
import {jobHistory} from '../../renderer/src/features/transcription/jobHistory';
const jobs:Job[]=Array.from({length:125},(_,i)=>({id:String(i),media:{path:`C:/Meetings/Meeting ${i}.webm`,name:`Meeting ${i}.webm`,size:0,duration:30,mediaType:'video',audioCodec:'opus'},settings:defaults,state:i===124?'Transcribing':i===123?'Queued':i%2?'Failed':'Completed',progress:0,stage:'',message:'',createdAt:i,outputs:[]}));
const options={query:'',filter:'all' as const,sort:'recent' as const,page:1,size:20};
describe('Transcription history',()=>{
 it('bounds rendering and sorts without mutating stored jobs',()=>{const result=jobHistory(jobs,options);expect(result.items).toHaveLength(20);expect(result.items[0].id).toBe('124');expect(result.pages).toBe(7);expect(jobs[0].id).toBe('0');});
 it('searches case-insensitive terms across names, paths and status',()=>{const result=jobHistory(jobs,{...options,query:'MEETINGS 12 failed'});expect(result.items.map(j=>j.id)).toEqual(['121']);});
 it('keeps queued and processing work available through one filter',()=>{expect(jobHistory(jobs,{...options,filter:'active'}).items.map(j=>j.id)).toEqual(['124','123']);});
 it('clamps a page when search or deletion shrinks the history',()=>{expect(jobHistory(jobs.slice(0,21),{...options,page:7}).page).toBe(2);expect(jobHistory([],{...options,page:7})).toMatchObject({items:[],page:1,pages:1,total:0});});
 it('uses natural filename ordering and supports larger pages',()=>{const result=jobHistory(jobs,{...options,sort:'name',size:100});expect(result.items[2].id).toBe('2');expect(result.items).toHaveLength(100);});
});
