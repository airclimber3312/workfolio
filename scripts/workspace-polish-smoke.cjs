// UI/IPC integration fixtures only. This does not test AI model inference quality.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
const {readProfile}=require('./test-profile.cjs');
(async()=>{
 const root=path.resolve('test-results','workspace-polish-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const ids=[1,2,3].map(i=>`71000000-0000-4000-8000-${String(i).padStart(12,'0')}`);
 const notes=[1,2].map(i=>({id:`72000000-0000-4000-8000-${String(i).padStart(12,'0')}`,title:'Notebook '+i,body:'Private writing '+i,updatedAt:Date.now()}));
 const jobs=ids.map((id,i)=>{
  const file=path.join(root,'Meeting '+(i+1)+'.webm'),cacheKey=String(i+1).repeat(64);fs.writeFileSync(file,'test-only media');
  fs.mkdirSync(path.join(root,'cache',cacheKey),{recursive:true});
  fs.writeFileSync(path.join(root,'cache',cacheKey,'final.json'),JSON.stringify({file,duration:1,model:'tiny',language:'en',speakers:{},segments:[{start:0,end:1,text:'Test-only transcript '+i}],settings:defaults}));
  return {id,cacheKey,media:{path:file,name:path.basename(file),duration:1,size:15,mediaType:'video'},settings:{...defaults,outputDirectory:root},state:'Completed',progress:1,stage:'complete',message:'Complete',createdAt:Date.now()+i,outputs:[]};
 });
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify(notes));
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,outputDirectory:root,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();
  // Replace only fixture-process handlers, without altering production implementation.
  await app.evaluate(({ipcMain})=>{
   ipcMain.removeHandler('models:library');ipcMain.handle('models:library',()=>[{id:'notes:qwen-1.5b',name:'Fixture note model',category:'notes',installed:true},{id:'live:zipformer-en-small',name:'Fixture caption model',category:'live',installed:true}]);
   let draft=0;ipcMain.removeHandler('note:assist');ipcMain.handle('note:assist',async()=>({text:'Fixture generated draft '+(++draft),provider:'fixture'}));
  });
  await page.reload();await expect(page.getByRole('navigation')).toBeVisible();
  const nav=name=>page.getByRole('navigation').getByRole('button',{name,exact:true}).click();
  await nav('Notes');await page.locator('.note-list button').filter({hasText:'Notebook 1'}).click();
  await page.getByLabel('Edit note').check();await page.getByLabel('Add note tags').fill('Team');await page.getByLabel('Add note tags').press('Enter');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('.toast-stack [role=status]')).toContainText('Note saved.');
  expect(await page.locator('.toast-stack').evaluate(e=>getComputedStyle(e).position)).toBe('fixed');
  expect(readProfile(root,'notes').find(n=>n.id===notes[0].id).tags).toEqual(['team']);
  await page.getByLabel('Search notes').fill('#team');await expect(page.locator('.note-list button')).toHaveCount(1);await page.getByLabel('Search notes').fill('');
  expect(await page.getByRole('textbox',{name:'Note body',exact:true}).evaluate(e=>getComputedStyle(e).borderTopWidth)).toBe('0px');
  await page.getByRole('button',{name:'Generate',exact:true}).click();await expect(page.getByRole('button',{name:'Add draft to note',exact:true})).toBeVisible();
  await page.locator('.note-list button').filter({hasText:'Notebook 2'}).click();await expect(page.getByRole('button',{name:'Add draft to note',exact:true})).toHaveCount(0);
  await page.locator('.note-list button').filter({hasText:'Notebook 1'}).click();await expect(page.getByRole('button',{name:'Add draft to note',exact:true})).toBeVisible();
  await nav('Overview');await nav('Notes');await expect(page.getByRole('button',{name:'Add draft to note',exact:true})).toBeVisible();
  await nav('Recording studio');await page.getByRole('button',{name:'New recording',exact:true}).first().click();
  const recording=page.getByRole('dialog',{name:'New recording'});await recording.getByLabel('AI meeting notes',{exact:true}).check();
  expect(await recording.locator('.note-model-picker label').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))).toBeLessThanOrEqual(12);
  const prompt=recording.getByLabel('Recording AI custom prompt');await expect(prompt).toBeHidden();await recording.getByText('Custom meeting prompt',{exact:true}).click();await prompt.fill('Focus on decisions and owners.');
  await expect.poll(()=>readProfile(root,'settings').recordingNotesPrompt).toBe('Focus on decisions and owners.');await recording.getByRole('button',{name:'Close recording setup'}).click();
  await nav('Transcript');await page.locator(`[data-job-id="${ids[0]}"]`).click();await page.locator('.transcript-ai>summary').click();
  await page.getByRole('button',{name:'Generate draft',exact:true}).click();await expect(page.getByRole('button',{name:'Save to Notes',exact:true})).toBeVisible();
  await page.locator(`[data-job-id="${ids[1]}"]`).click();await page.locator(`[data-job-id="${ids[0]}"]`).click();await expect(page.getByRole('button',{name:'Save to Notes',exact:true})).toBeVisible();
  const panel=page.locator('.transcript-job-panel');await panel.getByLabel('Select transcript Meeting 1.webm',{exact:true}).check();await panel.getByLabel('Select transcript Meeting 2.webm',{exact:true}).check();
  await panel.getByRole('button',{name:'Delete selected (2)',exact:true}).click();const deletion=page.getByRole('dialog',{name:'Delete transcript'});await expect(deletion.getByText('Delete 2 selected transcripts?',{exact:true})).toBeVisible();
  await deletion.getByRole('button',{name:'Cancel',exact:true}).click();expect(readProfile(root,'jobs')).toHaveLength(3);
  await panel.getByLabel('Select transcript Meeting 1.webm',{exact:true}).check();await panel.getByLabel('Select transcript Meeting 2.webm',{exact:true}).check();await panel.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await deletion.getByLabel('Delete transcript data and exported files').check();await deletion.getByRole('button',{name:'Confirm deletion',exact:true}).click();await expect(deletion).toBeHidden();expect(readProfile(root,'jobs')).toHaveLength(1);expect(fs.existsSync(jobs[0].media.path)).toBe(true);
  await nav('Transcribe');await page.getByRole('tab',{name:'Queue & history',exact:true}).click();await page.getByLabel('Select job Meeting 3.webm',{exact:true}).check();await page.getByRole('button',{name:'Delete selected (1)',exact:true}).click();await deletion.getByLabel('Delete original video/audio').check();await deletion.getByRole('button',{name:'Confirm deletion',exact:true}).click();await expect(deletion).toBeHidden();expect(readProfile(root,'jobs')).toHaveLength(1);expect(fs.existsSync(jobs[2].media.path)).toBe(false);
  console.log('PASS: compact recording model, collapsible persisted prompt, note tags/search, top-right toasts, borderless content, session drafts across note/job/navigation changes, and bulk selection/deletion with retained transcripts.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
