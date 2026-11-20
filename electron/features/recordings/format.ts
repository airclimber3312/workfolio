import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {supportsRecordingFormat, type AudioRecordingFormat, type RecordingFormat} from '../../../shared/recordingFormats';

const audioCodecs: Record<AudioRecordingFormat,string[]> = {
  webm: ['-c:a','libopus','-b:a','96k'],
  mp3: ['-c:a','libmp3lame','-b:a','192k'],
  m4a: ['-c:a','aac','-b:a','128k','-movflags','+faststart'],
  wav: ['-c:a','pcm_s16le'],
  flac: ['-c:a','flac','-sample_fmt','s16'],
};

export function recordingConversionArgs(source:string,target:string,screen:boolean,format:RecordingFormat):string[] {
  if(!supportsRecordingFormat(screen,format)||(screen&&format==='webm'))throw new Error('Unsupported recording conversion.');
  const codecs=screen ? format==='mkv' ? ['-map','0:v:0','-map','0:a:0?','-c','copy'] : ['-map','0:v:0','-map','0:a:0?','-c:v','libopenh264','-b:v','4M','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart']
    : ['-map','0:a:0','-vn',...audioCodecs[format as AudioRecordingFormat]];
  return ['-hide_banner','-loglevel','error','-nostdin','-y','-fflags','+genpts','-i',source,...codecs,target];
}

/** Final names are reserved without overwriting another recording; failed conversions keep the capture. */
export async function convertRecording(source:string,screen:boolean,format:RecordingFormat,ffmpeg:string,signal:AbortSignal):Promise<string> {
  if(!supportsRecordingFormat(screen,format))throw new Error('Unsupported recording format.');
  if(format==='webm')return source;
  const stat=fs.lstatSync(source),folder=path.dirname(source);
  if(!stat.isFile()||stat.isSymbolicLink()||!stat.size||fs.realpathSync(folder).toLowerCase()!==path.resolve(folder).toLowerCase())throw new Error('The captured recording is empty or its folder is linked.');
  const temp=path.join(folder,`.workfolio-converting-${randomUUID()}.${format}`);
  fs.closeSync(fs.openSync(temp,'wx'));
  try {
    await runConversion(source,temp,screen,format,ffmpeg,signal);
    if(!fs.statSync(temp).size)throw new Error('Recording conversion produced an empty file.');
    const stem=path.basename(source,path.extname(source));let number=1;
    for(;;){
      signal.throwIfAborted();
      const target=path.join(folder,`${stem}${number===1?'':` (${number})`}.${format}`);
      try{await fs.promises.copyFile(temp,target,fs.constants.COPYFILE_EXCL);return target;}
      catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;number++;}
    }
  } finally {await fs.promises.unlink(temp).catch(()=>{});}
}

function runConversion(source:string,target:string,screen:boolean,format:RecordingFormat,ffmpeg:string,signal?:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
      const child=spawn(ffmpeg,recordingConversionArgs(source,target,screen,format),{shell:false,windowsHide:true,stdio:['ignore','ignore','pipe'],signal});
      let details='';child.stderr.on('data',chunk=>{details=(details+chunk.toString()).slice(-4000);});
      child.on('error',error=>{details=error.message;});
      child.on('close',code=>{if(code===0&&!signal?.aborted)resolve();else reject(new Error(signal?.aborted?'Recording conversion interrupted.':details.trim()||`FFmpeg exited with code ${code}.`));});
  });
}

export async function extractAudio(source:string,target:string,format:AudioRecordingFormat,ffmpeg:string,overwrite=true) {
  if(path.extname(target).toLowerCase()!=='.'+format)throw new Error('Choose a filename ending in .'+format+'.');
  if(path.resolve(source).toLowerCase()===path.resolve(target).toLowerCase())throw new Error('Choose a different file for the audio.');
  const temp=path.join(path.dirname(target),'.workfolio-audio-'+randomUUID()+'.'+format);
  fs.closeSync(fs.openSync(temp,'wx'));
  try {
    await runConversion(source,temp,false,format,ffmpeg);
    if(!fs.statSync(temp).size)throw new Error('Audio conversion produced an empty file.');
    if(overwrite)await fs.promises.rename(temp,target);
    else await fs.promises.copyFile(temp,target,fs.constants.COPYFILE_EXCL);
  } finally {
    await fs.promises.unlink(temp).catch(()=>{});
  }
}
