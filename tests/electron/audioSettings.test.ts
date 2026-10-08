import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect,vi} from 'vitest';
vi.mock('electron',()=>({safeStorage:{}}));
import {Storage} from '../../electron/infrastructure/storage';
it('migrates old source-audio preferences without opting into whole-system capture',()=>{
 let store:Storage|undefined;
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workfolio-audio-'));
 try{
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({recordSystemAudio:true}));store=new Storage(root);expect(store.settings().recordSystemAudio).toBe(false);expect(store.settings().recordSourceAudio).toBe(true);
  store.saveSettings({...store.settings(),recordSystemAudio:true,recordSourceAudio:false});expect(store.settings().recordSystemAudio).toBe(true);expect(store.settings().recordSourceAudio).toBe(false);
 }finally{store?.database.close();fs.rmSync(root,{recursive:true,force:true});}
});
