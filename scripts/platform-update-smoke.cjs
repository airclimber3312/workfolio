const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
const {readProfile}=require('./test-profile.cjs');
(async()=>{
 const root=path.resolve('test-results','platform-update-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const id='41000000-0000-4000-8000-000000000001',key='a'.repeat(64),file=path.join(root,'Meeting.wav');
 const wav=Buffer.alloc(32044);wav.write('RIFF');wav.writeUInt32LE(32036,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(32000,40);fs.writeFileSync(file,wav);fs.writeFileSync(path.join(root,'Taken.wav'),wav);
 const settings={...defaults,outputDirectory:root,recordingDirectory:root,autoNotes:false,notesModel:'poe:fixture'};
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(settings));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([{id,cacheKey:key,media:{path:file,name:'Meeting.wav',duration:1,size:wav.length,mediaType:'audio',audioCodec:'pcm'},settings,state:'Completed',progress:1,stage:'complete',message:'Ready',createdAt:Date.now(),outputs:[]}]));
 fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file,duration:1,model:'tiny',language:'en',speakers:{A:'Alice',B:'Bob'},segments:[{start:0,end:.5,text:'First sentence.',speaker:'A'},{start:.5,end:1,text:'Second sentence.',speaker:'B'}],settings}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env,timeout:60000}),page=await app.firstWindow(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
   await app.evaluate(({ipcMain})=>{
     const replace=(name,handler)=>{ipcMain.removeHandler(name);ipcMain.handle(name,handler);};
     replace('models:library',()=>[{id:'live:nemotron-streaming',category:'live',name:'nemotron-streaming',installed:true},{id:'notes:ollama:phi4-mini',category:'notes',name:'ollama:phi4-mini',installed:true},{id:'support:silero',category:'support',name:'silero',installed:true},{id:'support:alignment:en',category:'support',name:'alignment:en',installed:true}]);
     replace('notes:providerModels',(_event,provider)=>[provider+':fixture']);
     replace('note:assist',(_event,input)=>{globalThis.smokeAssistantInput=input;return {text:'Fixture draft',provider:'poe'};});
   });
   await page.reload();const nav=async name=>page.getByRole('navigation').getByRole('button',{name,exact:true}).click();
   await nav('Transcribe');await page.getByLabel('Temporary speaker count').fill('3');await page.getByRole('heading',{name:'Your files',exact:true}).click();
   expect(readProfile(root,'settings').exactSpeakers).toBeNull();
   await nav('Transcript');await page.locator('[data-job-id="'+id+'"]').click();
   const segment=page.getByRole('textbox',{name:'Transcript segment 1',exact:true});await expect(segment).toBeVisible();
   await page.getByLabel('Show speakers', {exact:true}).uncheck();await expect(page.locator('.flow-speaker')).toHaveCount(0);
   await page.getByRole('button',{name:'Copy all',exact:true}).click();
   const copied=await app.evaluate(({clipboard})=>clipboard.readText());expect(copied).toContain('First sentence.');expect(copied).not.toContain('Alice');expect(copied).not.toContain('Bob');
   const name=page.locator('input[aria-label="Transcript name"]:visible');await name.fill('Taken');await name.press('Tab');await expect(name).toHaveValue('Meeting.wav');expect(fs.existsSync(file)).toBe(true);
   await name.fill('Renamed meeting');await name.press('Tab');await expect.poll(()=>readProfile(root,'jobs')[0].title).toBe('Renamed meeting');expect(fs.existsSync(path.join(root,'Renamed meeting.wav'))).toBe(true);
   await segment.fill('Unsaved edited source.');await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeEnabled();
   await page.locator('.transcript-ai > summary').click();await page.getByRole('button',{name:'Generate draft',exact:true}).click();await expect(page.locator('.assistant-result')).toContainText('Fixture draft');
   expect((await app.evaluate(()=>globalThis.smokeAssistantInput)).text).toContain('Unsaved edited source.');
   let saved=await page.evaluate(async id=>window.desktop.transcript(id),id);expect(saved.segments[0].text).toBe('First sentence.');await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeEnabled();
   await page.getByRole('button',{name:'Export files',exact:true}).click();const exportDialog=page.getByRole('dialog',{name:'Export transcript'});await exportDialog.getByRole('button',{name:'Export files',exact:true}).click();await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeEnabled();expect((await page.evaluate(async id=>window.desktop.transcript(id),id)).segments[0].text).toBe('First sentence.');await exportDialog.getByRole('button',{name:'Cancel',exact:true}).click();
   await page.getByRole('button',{name:'Save edits',exact:true}).click();await expect(page.getByRole('button',{name:'Save edits',exact:true})).toBeDisabled();
   await page.locator('.assistant-advanced > summary').click();const picker=page.locator('.transcript-ai');await picker.getByLabel('AI notes provider').selectOption('openrouter');await expect(page.getByRole('button',{name:'Generate draft',exact:true})).toBeDisabled();await picker.getByLabel('AI notes model').selectOption('openrouter:fixture');await expect(page.getByRole('button',{name:'Generate draft',exact:true})).toBeEnabled();
   await page.screenshot({path:path.join(root,'transcript.png'),fullPage:true});
   await nav('Settings');await expect(page.getByRole('heading',{name:'Meeting AI providers'})).toBeVisible();await expect(page.getByLabel('openai API key')).toBeVisible();
   await page.locator('select[aria-label="AI notes provider"]:visible').selectOption('local');await expect(page.locator('select[aria-label="AI notes model"]:visible').locator('option[value="ollama:phi4-mini"]')).toHaveCount(1);await expect(page.locator('select[aria-label="Live caption model"]:visible').locator('option')).toHaveCount(1);
   await page.evaluate(async()=>{await window.desktop.careerSaveProfile({id:'42000000-0000-4000-8000-000000000001',name:'Example profile',createdAt:1,updatedAt:1});});
   await page.reload();await nav('Profiles & applications');await page.getByRole('button',{name:'Profile',exact:true}).click();await page.locator('.career-section > summary').filter({hasText:'Company blacklist'}).click();await expect(page.getByLabel('Python',{exact:true})).toBeVisible();
   await page.getByRole('button',{name:'Connections',exact:true}).click();await page.locator('summary').filter({hasText:'Google Sheets / Drive API'}).click();await expect(page.getByRole('button',{name:'Import / replace JSON key'})).toBeVisible();await expect(page.getByLabel('Drive output folder')).toBeVisible();
   await page.screenshot({path:path.join(root,'profiles.png'),fullPage:true});expect(errors).toEqual([]);
   console.log('PASS: temporary speaker settings, speaker-free copying, blur rename and collision recovery, AI without transcript autosave, provider comboboxes, reduced catalog, profile stack checkboxes and service-account UI. '+root);
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy())).catch(()=>{});await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
