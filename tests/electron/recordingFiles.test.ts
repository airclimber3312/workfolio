import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {recordingFiles} from '../../electron/features/recordings/files';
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
