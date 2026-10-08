const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=process.env.TEST_MODEL_PROFILE?path.resolve(process.env.TEST_MODEL_PROFILE):path.resolve('test-results','model-library-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const ids=Array.from({length:65},()=>crypto.randomUUID());
 const jobs=ids.map((id,i)=>({id,media:{name:`Meeting ${i}.webm`,path:path.join(root,`Meeting ${i}.webm`),size:0,duration:10,mediaType:'video',audioCodec:'opus'},settings:defaults,state:'Completed',progress:1,stage:'Done',message:'Done',createdAt:Date.now()+i,outputs:[],cacheKey:String(i+1).repeat(64)}));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,outputDirectory:root}));
 jobs.forEach((job,i)=>{const cache=path.join(root,'cache',job.cacheKey);fs.mkdirSync(cache,{recursive:true});fs.writeFileSync(path.join(cache,'final.json'),JSON.stringify({file:job.media.path,duration:10,language:'en',model:'tiny',segments:[{start:0,end:4,text:`Discussion ${i}`}],speakers:{}}));});
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch(process.env.TRANSCRIBER_TEST_EXECUTABLE?{executablePath:process.env.TRANSCRIBER_TEST_EXECUTABLE,args:['--user-data-dir='+root],env}:{args:['.'],env});
 try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.getByRole('navigation').getByRole('button',{name:'Models',exact:true}).click();await expect(page.locator('.model-library-grid .model-card')).not.toHaveCount(0,{timeout:150000});
  await page.getByLabel('Search models').fill('zipformer');await expect(page.locator('.model-card')).toHaveCount(3);await page.getByLabel('Model category').selectOption('notes');await expect(page.getByRole('heading',{name:'No matching models'})).toBeVisible();
  await page.getByLabel('Search models').fill('');await expect(page.locator('.model-card')).toHaveCount(11);await page.getByLabel('Search models').fill('Qwen 0.5');await expect(page.locator('.model-card')).toHaveCount(1);await expect(page.getByRole('button',{name:'Download model',exact:true})).toBeEnabled();
  expect(await page.evaluate(async()=>{try{await window.desktop.downloadModel('notes:ollama:arbitrary-cloud');return false;}catch{return true;}})).toBe(true);
  await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
  for(const label of ['Transcription model','Live caption model','AI notes model'])await expect(page.getByLabel(label).locator('option[disabled]')).not.toHaveCount(0);
  await expect(page.getByRole('button',{name:'Install engine & download model',exact:true})).toHaveCount(0);
  await page.getByRole('navigation').getByRole('button',{name:'Transcript',exact:true}).click();await expect(page.getByRole('listbox',{name:'Select transcript'})).toBeVisible();await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(50);await page.getByLabel('Search transcript jobs').fill('Meeting 1.webm');await page.getByRole('option',{name:/Meeting 1.webm/}).click();await expect(page.getByRole('textbox',{name:'Transcript segment 1',exact:true})).toHaveText('Discussion 1');
  await page.getByLabel('Search transcript jobs').fill('Meeting 2.webm');await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);await page.getByRole('option',{name:/Meeting 2.webm/}).click();await expect(page.getByRole('textbox',{name:'Transcript segment 1',exact:true})).toHaveText('Discussion 2');
  await page.getByRole('textbox',{name:'Transcript segment 1',exact:true}).fill('Unsaved discussion');await page.getByLabel('Search transcript jobs').fill('Meeting 1.webm');page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('option',{name:/Meeting 1.webm/}).click();await expect(page.getByRole('textbox',{name:'Transcript segment 1',exact:true})).toHaveText('Unsaved discussion');page.once('dialog',dialog=>dialog.accept());await page.getByRole('option',{name:/Meeting 1.webm/}).click();await expect(page.getByRole('textbox',{name:'Transcript segment 1',exact:true})).toHaveText('Discussion 1');
  await page.locator('.transcript-ai > summary').click();await page.locator('.assistant-advanced > summary').click();await expect(page.getByLabel('AI notes model').locator('option[value="qwen-0.5b"]')).toHaveJSProperty('disabled',true);await expect(page.getByRole('button',{name:'Generate draft',exact:true})).toBeDisabled();
  await page.screenshot({path:path.join(root,'transcript-list.png')});
  if(process.env.TEST_MODEL_DOWNLOAD==='1'){
   await page.getByRole('navigation').getByRole('button',{name:'Models',exact:true}).click();await page.getByLabel('Model category').selectOption('live');await page.getByLabel('Search models').fill('lightweight 20M');if(!await page.getByRole('button',{name:'Downloaded',exact:true}).count()){await page.getByRole('button',{name:'Download model',exact:true}).click();await expect(page.getByRole('button',{name:'Downloading...',exact:true})).toBeDisabled();}await expect(page.getByRole('button',{name:'Downloaded',exact:true})).toBeDisabled({timeout:900000});
   await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByLabel('Live caption model').locator('option[value="zipformer-en-small"]')).toHaveJSProperty('disabled',false);await page.getByLabel('Live caption model').selectOption('zipformer-en-small');
   if(process.env.TEST_DELETE_REDOWNLOAD==='1'){
    await page.getByRole('navigation').getByRole('button',{name:'Models',exact:true}).click();await page.getByLabel('Model category').selectOption('live');await page.getByLabel('Search models').fill('lightweight 20M');await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});await page.getByRole('button',{name:'Delete model',exact:true}).click();await expect(page.getByRole('button',{name:'Download model',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Download model',exact:true}).click();await expect(page.getByRole('button',{name:'Downloaded',exact:true})).toBeDisabled({timeout:900000});console.log('PASS: genuine downloaded Zipformer model deleted and downloaded again through Models.');
   }
   console.log('PASS: genuine Zipformer 20M download through Models, progress/busy state and selection enabled after complete inventory verification.');
  }
  expect(errors).toEqual([]);console.log('PASS: model library search/category filters, validated IPC, disabled missing models, single download location and searchable transcript job list.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
