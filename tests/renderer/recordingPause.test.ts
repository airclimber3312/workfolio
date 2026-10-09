import {it,expect} from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';

it('flushes pre-pause PCM, excludes paused speech, resumes without losing samples and flushes while paused',()=>{
 let Processor:any;
 const sent:any[]=[];
 vm.runInNewContext(fs.readFileSync('renderer/src/audio/pcm-worklet.js','utf8'),{
  AudioWorkletProcessor:class {port={onmessage:undefined,postMessage:(value:any)=>sent.push(value)};},
  registerProcessor:(_name:string,type:any)=>{Processor=type;},Float32Array
 });
 const stream=new Processor(),feed=(value:number,count:number)=>stream.process([[new Float32Array(count).fill(value)]]);
 feed(1,128);stream.port.onmessage({data:'pause'});
 expect(Array.from(sent[0])).toEqual(Array(128).fill(1));expect(sent[1]).toBe('flushed');
 feed(9,8192);stream.port.onmessage({data:'flush'});expect(sent).toHaveLength(3);
 stream.port.onmessage({data:'resume'});feed(2,4096);feed(3,64);stream.port.onmessage({data:'flush'});
 expect(Array.from(sent[3])).toEqual(Array(4096).fill(2));expect(Array.from(sent[4])).toEqual(Array(64).fill(3));
 expect(sent[5]).toBe('flushed');
});
