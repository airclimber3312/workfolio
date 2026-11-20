import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {captureOptions,type Recording} from '../../shared/workspace';
import {settingsSchema} from '../../shared/schema';
import {recordingFiles,renameRecordingFiles} from '../../electron/features/recordings/files';
import {convertRecording,recordingConversionArgs} from '../../electron/features/recordings/format';

const options={name:'Meeting',screen:false,microphone:true,systemAudio:false,transcribe:false,notes:false};
describe('recording formats',()=>{
 it('migrates old settings and rejects incompatible audio/video formats at IPC validation',()=>{
  expect(settingsSchema.parse({}).recordingAudioFormat).toBe('webm');
  expect(settingsSchema.parse({}).recordingVideoFormat).toBe('webm');
  expect(captureOptions.parse(options).format).toBeUndefined();
  expect(()=>captureOptions.parse({...options,format:'mp4'})).toThrow('recording type');
  expect(()=>captureOptions.parse({...options,screen:true,format:'mp3'})).toThrow('recording type');
  expect(()=>settingsSchema.parse({recordingAudioFormat:'mp4'})).toThrow();
 });
 it('keeps ownership validation and format extensions when renaming converted media',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-formats-'));
  try{
   for(const format of ['mp4','mkv','mp3','m4a','wav','flac']){
    const source=path.join(root,'Original.'+format);fs.writeFileSync(source,'saved media');
    expect(()=>recordingFiles({id:randomUUID(),path:source} as Recording,'media')).toThrow('safely deleted');
    const row={id:randomUUID(),path:source,managedPath:source} as Recording;
    const target=renameRecordingFiles(row,'Renamed');expect(target).toBe(path.join(root,'Renamed.'+format));
    expect(recordingFiles({...row,path:target,managedPath:target},'media')).toEqual([target]);
   }
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
 it('rejects unsupported conversions before starting FFmpeg or touching files',async()=>{
  await expect(convertRecording('missing',false,'mp4','missing',new AbortController().signal)).rejects.toThrow('Unsupported');
 });
 it('maps only the audio stream for WebM extraction',()=>{
  const args=recordingConversionArgs('video.webm','video-audio.webm',false,'webm');
  expect(args.slice(-9)).toEqual(['video.webm','-map','0:a:0','-vn','-c:a','libopus','-b:a','96k','video-audio.webm']);
 });
});
