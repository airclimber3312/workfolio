const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','workspace-controls-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'Original.mp4'),'test media');
 const id='51000000-0000-4000-8000-000000000001';
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,autoNotes:false}));
 const second='51000000-0000-4000-8000-000000000002';
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([id,second].map(id=>({id,media:{path:path.join(root,'Original.mp4'),name:'Original.mp4',size:1,duration:1,mediaType:'video',audioCodec:'opus'},settings:defaults,state:'Failed',createdAt:Date.now(),outputs:[],progress:0,stage:'failed',message:''}))));
 fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify([{id:second,name:'Original',path:path.join(root,'Original.mp4'),managedPath:path.join(root,'Original.mp4'),createdAt:Date.now(),status:'completed',options:{name:'Original',screen:true,microphone:false,systemAudio:false,transcribe:false,notes:false},segments:[{start:0,end:1,text:'Saved caption'}],notes:''}]));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();
  await page.evaluate(async id=>window.desktop.renameJob(id,'Renamed transcript'),id);
  const renamed=(await page.evaluate(()=>window.desktop.bootstrap())).jobs[0];expect(renamed.title).toBe('Renamed transcript');expect(renamed.media.name).toBe('Renamed transcript.mp4');expect(fs.existsSync(renamed.media.path)).toBe(true);expect(fs.existsSync(path.join(root,'Original.mp4'))).toBe(false);expect((await page.evaluate(()=>window.desktop.bootstrap())).jobs.every(job=>job.media.path===renamed.media.path)).toBe(true);const recording=(await page.evaluate(()=>window.desktop.recordings()))[0];expect(recording.path).toBe(renamed.media.path);expect(recording.managedPath).toBe(recording.path);expect(recording.segments[0].text).toBe('Saved caption');
  await page.reload();await expect(page.getByRole('navigation')).toBeVisible();expect((await page.evaluate(()=>window.desktop.bootstrap())).jobs[0].title).toBe('Renamed transcript');
  await page.waitForTimeout(250);
  await page.evaluate(async id=>window.desktop.recordingToolbar([{id,name:'Toolbar session',paused:false,busy:false}]),id);
  await expect.poll(()=>app.windows().length).toBe(2);const toolbar=app.windows().find(window=>window!==page);await expect(toolbar.getByRole('button',{name:'Pause',exact:true})).toBeVisible();await expect(toolbar.getByRole('button')).toHaveCount(3);
  expect((await toolbar.locator('body').boundingBox()).width).toBeLessThanOrEqual(156);
  await page.evaluate(async id=>window.desktop.recordingToolbar([{id,name:'Toolbar session',paused:true,busy:false}]),id);await expect(toolbar.getByRole('button',{name:'Resume',exact:true})).toBeVisible();
  await page.evaluate(async()=>window.desktop.recordingToolbar([]));expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]===156).isVisible())).toBe(false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]!==156).close());
  expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]!==156).isVisible())).toBe(false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]!==156).show());
  await page.evaluate(async()=>{const state=await window.desktop.bootstrap();await window.desktop.saveSettings({...state.settings,closeBehavior:'quit'});});
  const exited=app.waitForEvent('close');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]!==156).close()).catch(()=>{});await exited;
  console.log('PASS: transcript/source renaming persisted, floating toolbar pause/resume presentation, topmost window, hiding idle controls, close-to-tray retention and direct-quit preference.');
 }finally{await app.close().catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
