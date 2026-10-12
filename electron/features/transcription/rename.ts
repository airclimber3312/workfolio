import fs from 'node:fs';
import path from 'node:path';
import {recordingMediaPath} from '../recordings/files';
import type {RecordingFormat} from '../../../shared/recordingFormats';

export function renameTranscriptSource(file:string,name:string):string {
 if(!path.isAbsolute(file))throw new Error('Invalid source media path.');
 const stat=fs.lstatSync(file),folder=path.dirname(file),extension=path.extname(file);
 if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(folder).toLowerCase()!==path.resolve(folder).toLowerCase()||!/^\.[a-z0-9]{1,12}$/i.test(extension))throw new Error('Choose a regular, unlinked source media file.');
 const stem=name.toLowerCase().endsWith(extension.toLowerCase())?name.slice(0,-extension.length):name;
 const target=recordingMediaPath(folder,stem,'',extension.slice(1) as RecordingFormat);
 if(target===file)return file;
 if(fs.existsSync(target)){
  const caseOnly=process.platform==='win32'&&target.toLowerCase()===file.toLowerCase();
  if(!caseOnly)throw new Error('A file already uses this name. Choose another name.');
 }
 fs.renameSync(file,target);return target;
}
