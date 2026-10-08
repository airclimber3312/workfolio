import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {recordingFiles,recordingMediaPath,renameRecordingFiles} from '../../electron/features/recordings/files';
import type {Recording} from '../../shared/workspace';

describe('recording file deletion boundary',()=>{
  it('allows only the recorder-owned media and exact sidecar',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-files-')),id=randomUUID();
    try{
      const file=path.join(root,'Meeting-'+id+'.webm');fs.writeFileSync(file,'media');
      expect(recordingFiles({id,path:file} as Recording)).toEqual([file,file.replace('.webm','.transcript.txt')]);
      expect(()=>recordingFiles({id,path:path.join(root,'unrelated.webm')} as Recording)).toThrow('safely deleted');
    }finally{fs.rmSync(root,{recursive:true,force:true});}
  });
});

describe('recording filename updates',()=>{
 it('renames media and transcript together without overwriting collisions',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-rename-')),id=randomUUID(),old=path.join(root,'Old-'+id+'.webm'),sidecar=old.replace('.webm','.transcript.txt');
  try{
   fs.writeFileSync(old,'media');fs.writeFileSync(sidecar,'words');const recording={id,path:old} as Recording,target=recordingMediaPath(root,'New / title',id);
   fs.writeFileSync(target.replace('.webm','.transcript.txt'),'keep');expect(()=>renameRecordingFiles(recording,'New / title')).toThrow('already uses');expect(fs.readFileSync(old,'utf8')).toBe('media');expect(fs.readFileSync(sidecar,'utf8')).toBe('words');
   fs.unlinkSync(target.replace('.webm','.transcript.txt'));expect(renameRecordingFiles(recording,'New / title')).toBe(target);expect(fs.existsSync(old)).toBe(false);expect(fs.existsSync(sidecar)).toBe(false);expect(fs.readFileSync(target,'utf8')).toBe('media');expect(fs.readFileSync(target.replace('.webm','.transcript.txt'),'utf8')).toBe('words');
   const lower=renameRecordingFiles({id,path:target,managedPath:target} as Recording,'new / title');expect(fs.readdirSync(root)).toContain(path.basename(lower));expect(fs.readFileSync(lower.replace('.webm','.transcript.txt'),'utf8')).toBe('words');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
 it('restores the transcript if moving the media fails',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-rollback-')),id=randomUUID(),old=path.join(root,'Old-'+id+'.webm'),sidecar=old.replace('.webm','.transcript.txt');
  const move=fs.renameSync;try{
   fs.writeFileSync(old,'media');fs.writeFileSync(sidecar,'words');vi.spyOn(fs,'renameSync').mockImplementation((from,to)=>{if(from===old)throw new Error('Media is locked');move(from,to);});
   expect(()=>renameRecordingFiles({id,path:old} as Recording,'New')).toThrow('locked');expect(fs.readFileSync(sidecar,'utf8')).toBe('words');expect(fs.readFileSync(old,'utf8')).toBe('media');
  }finally{vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});}
 });
});
