import fs from 'node:fs';
import path from 'node:path';
import type {Recording} from '../../../shared/workspace';

/** Only recorder-created media and its exact live-transcript sidecar are removable. */
export function recordingFiles(recording:Recording,part:'all'|'media'|'transcript'='all'):string[] {
  const media=path.resolve(recording.path);
  if(!path.isAbsolute(recording.path)||(!path.basename(media).endsWith('-'+recording.id+'.webm')&&(recording.managedPath!==recording.path||path.extname(media)!=='.webm')))throw new Error('This recording path cannot be safely deleted. Remove it from history and manage the file manually.');
  const folder=path.dirname(media);
  const files=part==='media'?[media]:part==='transcript'?[media.replace(/\.webm$/,'.transcript.txt')]:[media,media.replace(/\.webm$/,'.transcript.txt')];
  for(const file of files){
    if(path.dirname(file)!==folder)throw new Error('Invalid recording file path.');
    if(fs.existsSync(file)){
      const stat=fs.lstatSync(file);
      if(stat.isSymbolicLink()||!stat.isFile()||path.dirname(fs.realpathSync(file))!==fs.realpathSync(folder))throw new Error('Recording file is not a regular file in its saved folder.');
    }
  }
  return files;
}

/** Human-readable filenames; UUIDs remain in the private recording registry. */
export function recordingMediaPath(folder:string,name:string,id:string):string {
  const stem=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,100).replace(/[. ]+$/,'')||'Recording';
  return path.join(folder,`${/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)?'_'+stem:stem}.webm`);
}

/** Called only after the writer closes; preflight both destinations before moving either. */
export function renameRecordingFiles(recording:Recording,name:string):string {
  const [media,transcript]=recordingFiles(recording);
  const target=recordingMediaPath(path.dirname(media),name,recording.id),sidecar=target.replace(/\.webm$/,'.transcript.txt');
  if(target===media)return media;
  if(!fs.existsSync(media))throw new Error('The saved recording file is missing.');
  for(const [source,file] of [[media,target],[transcript,sidecar]])if(fs.existsSync(file)){
    const caseOnly=process.platform==='win32'&&source.toLowerCase()===file.toLowerCase()&&fs.existsSync(source)&&fs.lstatSync(source).isFile()&&fs.lstatSync(file).isFile()&&fs.statSync(source).dev===fs.statSync(file).dev&&fs.statSync(source).ino===fs.statSync(file).ino;
    if(!caseOnly)throw new Error('A file already uses this recording name. Choose another name.');
  }
  const hasTranscript=fs.existsSync(transcript);
  if(hasTranscript)fs.renameSync(transcript,sidecar);
  try{fs.renameSync(media,target);}catch(error){
    if(hasTranscript)try{fs.renameSync(sidecar,transcript);}catch{throw new Error(`Media rename failed; the transcript is preserved at ${sidecar}.`);}
    throw error;
  }
  return target;
}
