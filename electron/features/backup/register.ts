import {dialog,type BrowserWindow} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {Settings} from '../../../shared/schema';
import type {WorkspaceDatabase} from '../../infrastructure/database';
import {createBackup,inspectBackup,restoreBackup,type BackupProgress} from './archive';

export function registerBackup(handle:(channel:string,callback:()=>Promise<unknown>)=>void,options:{database:WorkspaceDatabase;window:()=>BrowserWindow;assertIdle:()=>void;lock:(value:boolean)=>void;notify:(value:BackupProgress|null)=>void;restored:(settings:Settings)=>void|Promise<void>}){
 const {database,window,assertIdle,lock,notify,restored}=options;
 handle('workspace:backup',async()=>{
  assertIdle();lock(true);
  try{
   const result=await dialog.showSaveDialog(window(),{title:'Back up workspace',defaultPath:'Workfolio-'+new Date().toISOString().slice(0,10)+'.wfb.gz',filters:[{name:'Compressed Workfolio backup',extensions:['gz']}]});
   if(result.canceled||!result.filePath)return null;
   if(!result.filePath.endsWith('.wfb.gz'))throw new Error('Use a .wfb.gz backup filename.');
   return await createBackup(database,result.filePath,notify);
  }finally{lock(false);notify(null);}
 });
 handle('workspace:restore',async()=>{
  assertIdle();lock(true);
  try{
   const result=await dialog.showOpenDialog(window(),{title:'Restore workspace backup',properties:['openFile'],filters:[{name:'Compressed Workfolio backup',extensions:['gz']}]});
   if(result.canceled)return false;
   const backup=await inspectBackup(result.filePaths[0],database.root,notify);
   try{
    const m=backup.manifest,confirmation=await dialog.showMessageBox(window(),{type:'warning',buttons:['Cancel','Replace workspace'],defaultId:0,cancelId:0,message:'Restore this backup and replace current workspace data?',detail:`${m.notes.length} notes, ${m.recordings.length} recordings, ${m.jobs.length} transcription jobs. Backup date: ${new Date(m.createdAt).toLocaleString('en-US')}. ${m.missing.length} unavailable note attachments were not included. Media files are not copied; original video/audio paths are retained. Save any unsaved edits first. Existing media files are kept. An automatic safety backup will be created before replacement.`});
    if(confirmation.response!==1)return false;
    notify({stage:'Creating safety backup',done:0,total:0});
    const safety=path.join(database.root,'backups');fs.mkdirSync(safety,{recursive:true});
    await createBackup(database,path.join(safety,'Before-restore-'+Date.now()+'.wfb.gz'),value=>notify({...value,stage:'Safety backup: '+value.stage}));
    await restored(restoreBackup(database,backup));return true;
   }finally{backup.dispose();}
  }finally{lock(false);notify(null);}
 });
}
