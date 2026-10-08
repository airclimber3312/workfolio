const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','bulk-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const recordings=['Keep files','Delete files A','Delete files B'].map(name=>{const id=crypto.randomUUID(),file=path.join(root,name+'-'+id+'.webm');fs.writeFileSync(file,'test media');fs.writeFileSync(file.replace('.webm','.transcript.txt'),'test transcript');return {id,name,path:file,createdAt:Date.now(),status:'completed',segments:[],notes:'',options:{name,screen:false,microphone:true,systemAudio:false,transcribe:false,notes:false}};});
 const noteId=crypto.randomUUID(),assetId=crypto.randomUUID(),assets=path.join(root,'note-assets');fs.mkdirSync(assets);fs.writeFileSync(path.join(assets,assetId+'.png'),'copied test asset');
 fs.writeFileSync(path.join(assets,'assets.json'),JSON.stringify([{id:assetId,noteId,name:'fixture.png',kind:'image',url:'noteasset://'+assetId,file:assetId+'.png',mime:'image/png'}]));
 fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify([{id:noteId,title:'Retain this note',body:'Retained until bulk notes deletion',recordingId:recordings[0].id,updatedAt:Date.now()}]));
 fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify(recordings));fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:path.join(root,'default-recordings')}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;const app=await electron.launch({...executable?{executablePath:path.resolve(executable),args:['--user-data-dir='+root]}:{args:['.']},env});try{
  const page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();
  await app.evaluate(({shell})=>{shell.openPath=async file=>{global.testOpenedFolder=file;return '';};});await page.getByRole('button',{name:'Open recording folder',exact:true}).click();expect(await app.evaluate(()=>global.testOpenedFolder)).toBe(path.join(root,'default-recordings'));
  await page.locator('.recording-row').filter({hasText:'Keep files'}).click();await page.getByRole('button',{name:'Open saved folder',exact:true}).click();expect(await app.evaluate(()=>global.testOpenedFolder)).toBe(root);await page.getByRole('button',{name:'Remove from history',exact:true}).click();await expect(page.getByLabel('Also permanently delete saved media and live transcript files')).not.toBeChecked();await page.getByRole('button',{name:'Cancel',exact:true}).click();expect(await page.evaluate(()=>window.desktop.recordings())).toHaveLength(3);
  await page.getByRole('button',{name:'Remove from history',exact:true}).click();await page.getByRole('button',{name:'Delete recordings',exact:true}).click();await expect(page.locator('.recording-row')).toHaveCount(2);expect(fs.existsSync(recordings[0].path)).toBe(true);
  await page.getByRole('button',{name:'Select all saved',exact:true}).click();await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await page.getByLabel('Also permanently delete saved media and live transcript files').check();await page.getByRole('button',{name:'Delete recordings',exact:true}).click();await expect(page.locator('.recording-row')).toHaveCount(0);
  for(const recording of recordings.slice(1)){expect(fs.existsSync(recording.path)).toBe(false);expect(fs.existsSync(recording.path.replace('.webm','.transcript.txt'))).toBe(false);}
  const active=await page.evaluate(()=>window.desktop.beginRecording({name:'Active',screen:false,microphone:true,systemAudio:false,transcribe:false,notes:false}));
  expect(await page.evaluate(async id=>{try{await window.desktop.deleteRecordings([id],true);return false;}catch{return true;}},active.id)).toBe(true);await page.evaluate(id=>window.desktop.finishRecording(id),active.id);
  await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Delete all notes',exact:true}).click();await expect(page.locator('.note-list button')).toHaveCount(0);expect(fs.existsSync(path.join(assets,assetId+'.png'))).toBe(false);expect(fs.existsSync(recordings[0].path)).toBe(true);expect(fs.existsSync(active.path)).toBe(true);
  console.log('PASS: open default/saved folders, bulk history/files, cancel, notes attachment cleanup, active recording guard and retained originals.');
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
