import {captureOptions} from '../../shared/workspace';
import { describe, it, expect } from 'vitest';
import { defaults, settingsSchema, transcriptSchema } from '../../shared/schema';
describe('IPC settings boundary', () => {
  it('round-trips defaults and strips secrets and arbitrary extra fields', () => {
    const parsed = settingsSchema.parse({...defaults, hfToken:'sensitive', command:'calc.exe'});
    expect(parsed).toEqual(defaults);
    expect(JSON.stringify(parsed)).not.toContain('sensitive');
  });
  it('requires formats only for enabled export and validates GPU and speaker settings', () => {
    for (const override of [{exportAfterTranscription:true,outputFormats:[]}, {outputFormats:['exe']}, {batchSize:0}, {concurrency:5}, {device:'arbitrary'}, {minSpeakers:4,maxSpeakers:2}, {align:false,wordTimestamps:true}, {temperature:NaN}]) expect(settingsSchema.safeParse({...defaults,...override}).success).toBe(false);
  });
  it('keeps automatic export off and permits in-app-only transcription',()=>{expect(defaults.exportAfterTranscription).toBe(false);expect(settingsSchema.safeParse({...defaults,outputFormats:[],outputDirectory:''}).success).toBe(true);});
  it('validates transcript timings and edits', () => {
    const base = {file:'F:\\media.wav',duration:3,language:'en',model:'tiny',speakers:{},segments:[{start:2,end:1,text:'invalid'}]};
    expect(transcriptSchema.safeParse(base).success).toBe(false);
    expect(transcriptSchema.safeParse({...base,segments:[{start:1,end:2,text:'Edited text'}]}).success).toBe(true);
    const edited=transcriptSchema.parse({...base,runtime:{device:'cuda',computeType:'float16'},segments:[{start:1,end:2,text:'Edited text'}]});
    expect(edited.runtime).toEqual({device:'cuda',computeType:'float16'});
    expect(transcriptSchema.parse({...edited,runtime:{}}).runtime).toBeUndefined();
    expect(transcriptSchema.safeParse({...edited,runtime:{device:'cpu'}}).success).toBe(false);
  });
});

it('defaults whole-system audio on for general capture and rejects mixing it with scoped audio',()=>{
 expect(defaults.recordSystemAudio).toBe(true);
 const base={name:'Meeting',screen:true,microphone:false,sourceId:'browser:fixture',transcribe:true,notes:false};
 expect(captureOptions.safeParse({...base,systemAudio:true,sourceAudio:true}).success).toBe(false);
 for(const choice of [{systemAudio:true,sourceAudio:false},{systemAudio:false,sourceAudio:true}])expect(captureOptions.safeParse({...base,...choice}).success).toBe(true);
});
