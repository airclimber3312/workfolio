const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','model-delete-'+Date.now());fs.mkdirSync(root,{recursive:true});
 // Local file fixtures exercise detection/deletion, never model inference.
 const target=path.join(root,'models/models--pyannote--speaker-diarization-community-1/snapshots/legacy');fs.mkdirSync(target,{recursive:true});
 fs.writeFileSync(path.join(target,'config.yaml'),'pipeline:\n  params:\n    segmentation: $model/segmentation\n    embedding: $model/embedding\n    plda: $model/plda\n');
 for(const name of ['segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']){const file=path.join(target,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture');}
 const qwen=path.join(root,'notes-model/local/Qwen2.5-0.5B-Instruct');fs.mkdirSync(qwen,{recursive:true});for(const name of ['model.safetensors','config.json','tokenizer.json','tokenizer_config.json'])fs.writeFileSync(path.join(qwen,name),'fixture');
 const keep=path.join(root,'retained-transcript.txt');fs.writeFileSync(keep,'Keep this transcript.');fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,outputDirectory:root}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch(process.env.TRANSCRIBER_TEST_EXECUTABLE?{executablePath:process.env.TRANSCRIBER_TEST_EXECUTABLE,args:['--user-data-dir='+root],env}:{args:['.'],env});
 try{
  const page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Models',exact:true}).click();await expect(page.locator('.model-library-grid .model-card')).not.toHaveCount(0,{timeout:150000});await page.evaluate(()=>window.desktop.system());
  await app.evaluate(({dialog})=>{global.testModelDeleteAnswer=0;dialog.showMessageBox=async()=>({response:global.testModelDeleteAnswer});});
  await page.getByLabel('Search models').fill('speaker-diarization-community-1');await expect(page.getByRole('button',{name:'Downloaded',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Delete model',exact:true}).click();await expect(page.getByRole('button',{name:'Delete model',exact:true})).toBeEnabled();expect(fs.existsSync(target)).toBe(true);
  await app.evaluate(()=>{global.testModelDeleteAnswer=1;});await page.getByRole('button',{name:'Delete model',exact:true}).click();await expect(page.getByRole('button',{name:'Download model',exact:true})).toBeEnabled({timeout:30000});expect(fs.existsSync(target)).toBe(false);expect(fs.existsSync(qwen)).toBe(true);expect(fs.readFileSync(keep,'utf8')).toBe('Keep this transcript.');
  await page.getByLabel('Search models').fill('Qwen 0.5');await page.getByRole('button',{name:'Delete model',exact:true}).click();await expect(page.getByRole('button',{name:'Download model',exact:true})).toBeEnabled();expect(fs.existsSync(qwen)).toBe(false);
  await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByLabel('AI notes model').locator('option[value="qwen-0.5b"]')).toHaveJSProperty('disabled',true);
  console.log('PASS: marker-free speaker cache recognition, cancel/confirm deletion, all-category note deletion, refreshed selection availability, re-download buttons and retained transcripts.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
