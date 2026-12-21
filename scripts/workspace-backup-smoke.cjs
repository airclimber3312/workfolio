const {_electron:electron,chromium,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','workspace-backup-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const video=path.join(root,'Deleted meeting.webm'),id=randomUUID(),key='d'.repeat(64),noteId=randomUUID(),recordingId=randomUUID(),assetId=randomUUID();
 fs.mkdirSync(path.join(root,'note-assets'));fs.writeFileSync(path.join(root,'note-assets',assetId+'.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=','base64'));
 const asset={id:assetId,noteId,name:'Diagram.png',kind:'image',mime:'image/png',file:assetId+'.png',url:'noteasset://'+assetId};
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,theme:'dark',recordingDirectory:root,outputDirectory:root}));
 fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify([{id:noteId,title:'Backup meeting',body:'Keep these decisions',updatedAt:Date.now(),tags:['work'],assets:[asset],markdown:'![Diagram]('+asset.url+')'}]));
 fs.writeFileSync(path.join(root,'note-assets','assets.json'),JSON.stringify([asset]));
 fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify([{id:recordingId,name:'Deleted recording',path:video,createdAt:Date.now(),status:'completed',options:{name:'Meeting',screen:true,microphone:true,systemAudio:false,transcribe:true,notes:false},segments:[{start:0,end:1,text:'Retained caption'}],notes:''}]));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([{id,cacheKey:key,media:{path:video,name:path.basename(video),duration:1,size:10,mediaType:'video'},settings:defaults,state:'Completed',createdAt:Date.now(),progress:1,stage:'Done',message:'Done',outputs:[]}]));
 fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file:video,duration:1,language:'en',model:'tiny',settings:defaults,speakers:{},segments:[{start:0,end:1,text:'Retained transcript'}]}));
 const env={...process.env,TRANSCRIBER_PROFILE:root,TRANSCRIBER_CAPTURE_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});let browser;
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();page.setDefaultTimeout(20000);
  const nav=name=>page.getByRole('navigation').getByRole('button',{name,exact:true}).click();
  await nav('Transcript');await page.locator('.transcript-job-list [role=option]').click();await expect(page.getByRole('alert').filter({hasText:'may have been deleted'})).toBeVisible();await expect(page.getByRole('textbox',{name:'Transcript segment 1'})).toHaveText('Retained transcript');
  await nav('Recording studio');await expect(page.getByRole('alert').filter({hasText:'may have been deleted'})).toBeVisible();
  browser=await chromium.launch({channel:'chrome',headless:true});const helper=await browser.newPage();
  const url=await page.evaluate(()=>window.desktop.openBrowserCapture('window',false));expect(new URL(url).searchParams.get('theme')).toBe('dark');await helper.goto(url);expect(await helper.evaluate(()=>getComputedStyle(document.body).backgroundColor)).toBe('rgb(17, 21, 25)');
  await page.evaluate(async()=>{const state=await window.desktop.bootstrap();await window.desktop.saveSettings({...state.settings,theme:'light'});});const light=await page.evaluate(()=>window.desktop.openBrowserCapture('window',false));await helper.goto(light);expect(await helper.evaluate(()=>getComputedStyle(document.body).backgroundColor)).toBe('rgb(243, 245, 243)');
  const archive=path.join(root,'workspace.wfb.gz');
  await app.evaluate(({dialog},archive)=>{
   dialog.showSaveDialog=()=>new Promise(resolve=>{globalThis.finishBackupSelection=()=>resolve({canceled:false,filePath:archive});});
   dialog.showOpenDialog=async()=>({canceled:false,filePaths:[archive]});
   dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
  },archive);
  // Startup diagnostics must finish before the intentionally exclusive backup operation.
  await page.evaluate(()=>{
   window.backupTestStages=[];
   window.desktop.onUpdate(event=>{if(event.backupProgress)window.backupTestStages.push(event.backupProgress.stage);});
  });
  await expect.poll(async()=>page.evaluate(async()=>{
   if(!window.backupTestRequest){
    window.backupTestRequest=window.desktop.backupWorkspace().catch(error=>{
     if(!error.message.includes('Finish recordings'))throw error;
     window.backupTestRequest=undefined;
    });
   }
   return window.backupTestStages.includes('Choose a backup location');
  }),{timeout:60000}).toBe(true);
  await expect(page.getByRole('progressbar',{name:'Choose a backup location'})).toBeVisible();
  await nav('Notes');
  await expect(page.locator('.note-list button').filter({hasText:'Backup meeting'})).toBeVisible();
  await app.evaluate(()=>globalThis.finishBackupSelection());
  expect(await page.evaluate(()=>window.backupTestRequest)).toMatchObject({path:archive});
  expect(await page.evaluate(()=>window.backupTestStages)).toEqual(expect.arrayContaining(['Reading workspace data','Checking file contents','Compressing backup']));
  expect(fs.statSync(archive).size).toBeLessThan(20000);
  await page.evaluate(()=>window.desktop.deleteAllNotes());expect(await page.evaluate(()=>window.desktop.notes())).toHaveLength(0);
  await nav('Settings');
  await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Storage',exact:true}).click();
  await page.evaluate(()=>{
   sessionStorage.removeItem('restore-smoke-stages');
   window.desktop.onUpdate(event=>{
    if(!event.backupProgress)return;
    const previous=JSON.parse(sessionStorage.getItem('restore-smoke-stages')||'[]');
    if(previous.at(-1)!==event.backupProgress.stage){
     sessionStorage.setItem('restore-smoke-stages',JSON.stringify([...previous,event.backupProgress.stage]));
    }
   });
  });
  await page.getByRole('button',{name:'Restore backup',exact:true}).click();
  await expect.poll(async()=>page.evaluate(()=>window.desktop.notes()).then(notes=>notes.length).catch(()=>0),{timeout:60000}).toBe(1);
  await expect(page.getByRole('navigation')).toBeVisible();expect(fs.readdirSync(path.join(root,'backups')).some(file=>file.endsWith('.wfb.gz'))).toBe(true);
  await expect.poll(()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('restore-smoke-stages')||'[]'))).toEqual(expect.arrayContaining([
   'Verifying backup','Review restore confirmation','Safety backup · Reading workspace data','Restoring files','Updating workspace data',
  ]));
  expect((await page.evaluate(()=>window.desktop.recordings()))[0].path).toBe(video);expect(fs.existsSync(video)).toBe(false);
  const restored=(await page.evaluate(()=>window.desktop.notes()))[0];expect(restored.tags).toEqual(['work']);expect(restored.assets).toHaveLength(1);
  await nav('Notes');await page.locator('.note-list button').filter({hasText:'Backup meeting'}).click();await expect(page.getByRole('textbox',{name:'Note body'}).locator('img')).toBeVisible();
  await page.getByLabel('Filter notes by date',{exact:true}).fill('2099-01-01');await expect(page.locator('.note-list button')).toHaveCount(0);await page.getByRole('button',{name:'Clear notes date filter',exact:true}).click();await expect(page.locator('.note-list button')).toHaveCount(1);
  console.log('PASS: missing-media warnings preserve saved text, picker light/dark theme, compressed path-only backup, restore preview/confirmation, safety backup, attachment restore and note date filtering.');
 }finally{await browser?.close();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
