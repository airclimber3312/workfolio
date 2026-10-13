const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','notification-ui-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,autoNotes:false}));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(Array.from({length:3},(_,i)=>({id:`71000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,media:{path:path.join(root,`Item ${i+1}.wav`),name:`Item ${i+1}.wav`,duration:1,size:10,mediaType:'audio',audioCodec:'pcm'},settings:defaults,state:'Failed',createdAt:Date.now()+i,progress:0,stage:'failed',message:'Test fixture',outputs:[]}))));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();
  await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
  await app.evaluate(({dialog})=>{global.exportOpened=false;dialog.showSaveDialog=()=>new Promise(resolve=>{global.exportOpened=true;global.finishExport=resolve;});});
  await page.getByRole('button',{name:'Export settings',exact:true}).click();await expect.poll(()=>app.evaluate(()=>global.exportOpened)).toBe(true);
  await expect(page.locator('.toast-card')).toHaveCount(0);await expect(page.getByRole('button',{name:'Export settings',exact:true})).toBeDisabled();
  const exported=path.join(root,'exported.json');await app.evaluate((_,file)=>global.finishExport({canceled:false,filePath:file}),exported);
  await expect(page.locator('.toast-card')).toContainText('Settings exported.');expect(JSON.parse(fs.readFileSync(exported,'utf8')).autoNotes).toBe(false);
  const card=page.locator('.toast-card');await card.hover();await expect(card).toHaveClass(/is-paused/);expect(await card.locator('.toast-lifetime').evaluate(node=>getComputedStyle(node).animationPlayState)).toBe('paused');
  await page.waitForTimeout(8200);await expect(card).toBeVisible();await card.screenshot({path:path.join(root,'toast.png')});
  await card.getByRole('button',{name:'Dismiss notice'}).click();await expect(card).toHaveClass(/is-leaving/);await expect(card).toHaveCount(0);
  await page.getByRole('button',{name:'Export settings',exact:true}).click();await app.evaluate(()=>global.finishExport({canceled:true}));await expect(page.getByRole('button',{name:'Export settings',exact:true})).toBeEnabled();await expect(page.locator('.toast-card')).toHaveCount(0);
  await page.getByRole('button',{name:'Export settings',exact:true}).click();await app.evaluate((_,folder)=>global.finishExport({canceled:false,filePath:folder}),root);await expect(page.locator('.toast-card[role=alert]')).toBeVisible();await expect(page.locator('.toast-card')).not.toContainText('Settings exported.');
  await page.getByRole('button',{name:'Dismiss error',exact:true}).click();await expect(page.locator('.toast-card')).toHaveCount(0);
  await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});await page.getByRole('button',{name:'Import',exact:true}).click();await expect(page.getByRole('button',{name:'Import',exact:true})).toBeEnabled();await expect(page.locator('.toast-card')).toHaveCount(0);
  await page.getByRole('navigation').getByRole('button',{name:'Transcribe',exact:true}).click();await page.getByRole('tab',{name:'Queue & history',exact:true}).click();
  const expand=page.locator('.job-expand');await expect(expand).toHaveCount(3);await expand.nth(0).click();await expect(expand.nth(0)).toHaveAttribute('aria-expanded','true');await expand.nth(1).click();await expect(expand.nth(0)).toHaveAttribute('aria-expanded','false');await expect(expand.nth(1)).toHaveAttribute('aria-expanded','true');await expect(page.locator('.job-details:not([hidden])')).toHaveCount(1);await expand.nth(1).click();await expect(page.locator('.job-details:not([hidden])')).toHaveCount(0);
  await page.waitForTimeout(300);await page.evaluate(()=>window.desktop.recordingToolbar([{id:'71000000-0000-4000-8000-000000000001',name:'Styled toolbar',paused:false,busy:false}]));
  await expect.poll(()=>app.windows().length).toBe(2);const toolbar=app.windows().find(window=>window!==page);await expect(toolbar.getByRole('button')).toHaveCount(3);expect((await toolbar.getByRole('button',{name:'Pause',exact:true}).boundingBox()).width).toBe(28);await toolbar.screenshot({path:path.join(root,'toolbar.png')});
  console.log('PASS: pending export is silent, confirmed file export notifies, cancellation stays silent, failed writes show errors, hover pauses toast expiry, exit animates, queue accordion is exclusive, toolbar has three 28px icon buttons.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
