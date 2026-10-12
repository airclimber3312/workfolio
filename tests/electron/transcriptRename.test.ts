import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect} from 'vitest';
import {renameTranscriptSource} from '../../electron/features/transcription/rename';
it('renames source media in its folder, retains extensions, and refuses collisions',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-source-'));
 try{
  const original=path.join(root,'Original.mp4');fs.writeFileSync(original,'source');
  fs.writeFileSync(path.join(root,'Taken.mp4'),'keep');expect(()=>renameTranscriptSource(original,'Taken')).toThrow('already uses');expect(fs.readFileSync(original,'utf8')).toBe('source');
  const renamed=renameTranscriptSource(original,'New.mp4');expect(renamed).toBe(path.join(root,'New.mp4'));expect(fs.existsSync(original)).toBe(false);expect(fs.readFileSync(renamed,'utf8')).toBe('source');
  const safe=renameTranscriptSource(renamed,'../Bad/name');expect(path.dirname(safe)).toBe(root);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
