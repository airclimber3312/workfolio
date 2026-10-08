const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','meeting-assistant-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const id=crypto.randomUUID(),key='a'.repeat(64),recordingId=crypto.randomUUID();
 const filename='Kinaxis-daily-Z-27beSe04-98dc-4e85-90b3-df60e78beb99.webm',media={path:path.join(root,filename),name:filename,size:0,duration:30,mediaType:'video',audioCodec:'opus'};
 const job={id,media,settings:defaults,state:'Completed',progress:1,stage:'Done',message:'',createdAt:Date.now(),outputs:[],cacheKey:key};
 const partial={...job,id:crypto.randomUUID(),cacheKey:'b'.repeat(64),media:{...media,path:path.join(root,'Partial.webm'),name:'Partial.webm'},state:'Failed'};
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([job,partial]));fs.mkdirSync(path.join(root,'cache',key),{recursive:true});
 fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file:media.path,language:'en',duration:30,segments:[{start:0,end:10,text:'Maya will send the agenda Friday.'}],speakers:{}}));
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root}));
 fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify([{id:recordingId,name:'Recorded meeting',path:path.join(root,'Recorded.webm'),createdAt:Date.now(),status:'completed',options:{name:'Recorded meeting',screen:true,microphone:true,systemAudio:false,sourceAudio:false,transcribe:true,notes:false},segments:[{start:0,end:2,text:'Discuss the agenda.'}],notes:''}]));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env});try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',error=>errors.push(error.message));await expect(page.getByRole('navigation')).toBeVisible();
  await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();await page.getByRole('button',{name:'New note',exact:true}).click();
  await expect(page.getByLabel('AI source').locator('option')).toHaveCount(3);
  expect(await page.getByLabel('AI source').locator('option').allTextContents()).toEqual(['Current note','Recorded meeting','Kinaxis-daily-Z']);
  await page.getByLabel('AI notes model').selectOption('ollama:phi4-mini');await page.getByRole('button',{name:'Test local model',exact:true}).click();await expect(page.locator('.model-setup [role=status]')).toContainText('Start Ollama',{timeout:30000});
  expect(await page.evaluate(async()=>{try{await window.desktop.noteModelStatus('ollama:remote-cloud');return false;}catch{return true;}})).toBe(true);
  await page.getByRole('navigation').getByRole('button',{name:'Transcript',exact:true}).click();await page.getByLabel('Select transcript').selectOption(id);
  await expect(page.getByLabel('Transcript AI action')).toBeVisible({timeout:30000});await expect(page.getByLabel('Transcript AI action').locator('option')).toHaveCount(6);
  await page.getByLabel('Transcript AI action').selectOption('questions');await expect(page.getByRole('button',{name:'Generate draft',exact:true})).toBeDisabled();await page.getByLabel('Transcript AI instruction').fill('Who will send the agenda?');await expect(page.getByRole('button',{name:'Generate draft',exact:true})).toBeEnabled();
  await page.locator('.transcript-ai').getByLabel('AI notes model').selectOption('ollama:deepseek-r1:1.5b');await page.getByLabel('Transcript AI device').selectOption('cpu');await expect(page.locator('.transcript-ai').getByLabel('AI notes model').locator('option')).toHaveCount(11);
  await page.locator('.transcript-ai').getByLabel('AI notes model').selectOption('ollama:llama4:scout');await expect(page.locator('.transcript-ai .model-setup')).toContainText('67 GB');await expect(page.locator('.transcript-ai').getByRole('button',{name:'Download model',exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);await page.screenshot({path:path.join(root,'transcript-assistant.png')});console.log('PASS: real Electron source filtering, clean historical names, model choices, local-runner connection error, validated model IPC, transcript assistant actions and instruction gating. No Ollama inference was available on this computer.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
