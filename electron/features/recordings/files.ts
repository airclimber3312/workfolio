import fs from 'node:fs';
import path from 'node:path';
import type {Recording} from '../../../shared/workspace';

/** Only recorder-created media and its exact live-transcript sidecar are removable. */
export function recordingFiles(recording:Recording):string[] {
  const media=path.resolve(recording.path);
  if(!path.isAbsolute(recording.path)||!path.basename(media).endsWith('-'+recording.id+'.webm'))throw new Error('This recording path cannot be safely deleted. Remove it from history and manage the file manually.');
  const folder=path.dirname(media);
  const files=[media,media.replace(/\.webm$/,'.transcript.txt')];
  for(const file of files){
    if(path.dirname(file)!==folder)throw new Error('Invalid recording file path.');
    if(fs.existsSync(file)){
      const stat=fs.lstatSync(file);
      if(stat.isSymbolicLink()||!stat.isFile()||path.dirname(fs.realpathSync(file))!==fs.realpathSync(folder))throw new Error('Recording file is not a regular file in its saved folder.');
    }
  }
  return files;
}
