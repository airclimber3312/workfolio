// Isolated UI lifecycle fixtures; job-state events are simulated, transcript IPC uses SQLite.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','transcript-completion-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const jobs=Array.from({length:6},(_,i)=>{
  const id=`74000000-0000-4000-8000-${String(i).padStart(12,'0')}`,file=path.join(root,`Result ${i+1}.wav`),key=String(i+1).repeat(64);
  fs.writeFileSync(file,'test-only media');fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file,duration:1,model:'tiny',language:'en',speakers:{},segments:[{start:0,end:1,text:'Transcript '+(i+1)}],settings:defaults}));
  return {id,cacheKey:i===5?undefined:key,media:{path:file,name:path.basename(file),mediaType:'audio',duration:1,size:15},settings:defaults,state:i===0||i===5?'Completed':'Failed',createdAt:Date.now()+i,endedAt:Date.now(),progress:1,stage:'Done',message:'Done',outputs:[]};
 });
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();const saved=(await page.evaluate(()=>window.desktop.bootstrap())).jobs;
  const states=['Completed','Failed','Cancelled','Queued','Transcribing','Completed'];let current=saved.map((job,i)=>({...job,state:states[i]}));
  const update=async()=>{await app.evaluate(({BrowserWindow},jobs)=>BrowserWindow.getAllWindows()[0].webContents.send('update',{jobs}),current);};
  const nav=async name=>page.getByRole('navigation').getByRole('button',{name,exact:true}).click();await update();await nav('Transcript');
  const option=id=>page.locator(`.transcript-job-list [data-job-id="${id}"]`),segment=page.getByRole('textbox',{name:'Transcript segment 1'});
  await expect(page.locator('.transcript-job-list [role=option]')).toHaveCount(1);await option(saved[0].id).click();await expect(segment).toHaveText('Transcript 1');
  await page.getByLabel('Search transcript jobs').fill('Result 1');await option(saved[0].id).click();await expect(page.getByLabel('Search transcript jobs')).toHaveValue('Result 1');await expect(page.locator('.transcript-job-list [role=option]')).toHaveCount(1);await page.getByLabel('Search transcript jobs').fill('');
  const today=new Date();const day=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;await page.getByLabel('Filter transcripts by date',{exact:true}).fill(day);await option(saved[0].id).click();await expect(page.getByLabel('Filter transcripts by date',{exact:true})).toHaveValue(day);await page.getByRole('button',{name:'Clear transcripts date filter',exact:true}).click();
  await nav('Transcribe');await page.getByRole('tab',{name:/Queue & history/}).click();await expect(page.locator('.job-review')).toHaveCount(1);
  // Change data without changing ID or cache key, then explicitly review the same selection.
  const replacement=await page.evaluate(id=>window.desktop.transcript(id),saved[0].id);replacement.segments[0].text='Refreshed same selected transcript';await page.evaluate(async({id,data})=>window.desktop.saveTranscript(id,data),{id:saved[0].id,data:replacement});
  await page.getByRole('button',{name:'Review transcript Result 1.wav',exact:true}).click();await expect(segment).toHaveText(replacement.segments[0].text);
  // A selected job leaves Completed and re-enters it with the same cache key.
  current=current.map(job=>job.id===saved[0].id?{...job,state:'Transcribing'}:job);await update();await expect(option(saved[0].id)).toHaveCount(0);await expect(segment).toHaveCount(0);await nav('Transcribe');
  current=current.map(job=>job.id===saved[0].id?{...job,state:'Completed',endedAt:Date.now()+10}:job);await update();await page.getByRole('button',{name:'Review transcript Result 1.wav',exact:true}).click();await expect(segment).toHaveText(replacement.segments[0].text);
  await segment.fill('Unsaved edits stay');await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeEnabled();await nav('Transcribe');await page.getByRole('button',{name:'Review transcript Result 1.wav',exact:true}).click();await expect(segment).toHaveText('Unsaved edits stay');await page.getByRole('button',{name:'Save edits',exact:true}).click();await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeDisabled();
  // Export never removes a completed result or resets its editor/search state.
  await page.getByLabel('Search transcript jobs').fill('Result 1');await segment.fill('Edits retained while exporting');
  for(const state of ['Queued','Preparing','Exporting','Failed','Cancelled','Completed']){
   current=current.map(job=>job.id===saved[0].id?{...job,action:'export',state,endedAt:state==='Queued'?undefined:Date.now()+30}:job);await update();
   await expect(option(saved[0].id)).toHaveCount(1);await expect(option(saved[0].id)).toHaveAttribute('aria-selected','true');
   await expect(segment).toHaveText('Edits retained while exporting');await expect(page.getByLabel('Search transcript jobs')).toHaveValue('Result 1');
   if(['Queued','Preparing','Exporting'].includes(state))await expect(page.getByRole('button',{name:'Export in progress...',exact:true})).toBeDisabled();
  }
  await page.getByLabel('Search transcript jobs').fill('');await page.getByRole('button',{name:'Save edits',exact:true}).click();
  // Another running entry appears only when it successfully completes.
  current=current.map(job=>job.id===saved[4].id?{...job,state:'Completed',endedAt:Date.now()+20}:job);await update();await expect(page.locator('.transcript-job-list [role=option]')).toHaveCount(2);await option(saved[4].id).click();await expect(segment).toHaveText('Transcript 5');
  await nav('Overview');await page.locator('.recent-job').filter({hasText:'Result 4.wav'}).click();await expect(page.getByRole('tab',{name:/Queue & history/})).toHaveAttribute('aria-selected','true');
  console.log('PASS: completed-only list and Review buttons, missing-cache/failed/cancelled/queued/running exclusion, same-ID Review refresh, completion with unchanged cache key, unsaved-edit preservation and overview routing.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
