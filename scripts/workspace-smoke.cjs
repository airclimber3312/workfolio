const { _electron: electron, expect }=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','workspace-'+Date.now()),output=path.join(root,'recordings');fs.mkdirSync(output,{recursive:true});
 const cold=process.env.WORKFOLIO_COLD_START==='1';
 const ai=process.env.WORKFOLIO_MEETING_NOTES==='1';
 if(ai)fs.cpSync(path.resolve('test-results/notes-ai/notes-model/models--Qwen--Qwen2.5-0.5B-Instruct'),path.join(root,'notes-model/models--Qwen--Qwen2.5-0.5B-Instruct'),{recursive:true});
 const model='sherpa-onnx-streaming-zipformer-en-20M-2023-02-17';if(!cold)fs.cpSync(path.resolve('test-results/streaming/streaming-models',model),path.join(root,'streaming-models',model),{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:output,outputDirectory:output,liveModel:cold?'zipformer-en':'zipformer-en-small',liveDevice:cold?'auto':'cpu',recordScreen:false,recordSystemAudio:false,autoNotes:ai,notesModel:'qwen-0.5b'}));
 const fixture=path.resolve('test-results/streaming/fixture/test_wavs/0.wav');
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const captureArgs=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+fixture];
 const app=await electron.launch({... (executable ? {executablePath:path.resolve(executable),args:['--user-data-dir='+root,...captureArgs]} : {args:['.',...captureArgs]}),env,timeout:60000});
 const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  await expect(page.getByRole('heading',{name:'Your work, a little more together.'})).toBeVisible();
  await expect.poll(()=>page.locator('.overview-card').first().evaluate(e=>getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');
  await page.screenshot({path:path.join(root,'overview.png'),fullPage:true});
  const nav=page.getByRole('navigation');
  await nav.getByRole('button',{name:'Mail',exact:true}).click();await expect(page.getByRole('heading',{name:'All your mail. One calm inbox.'})).toBeVisible();
  await nav.getByRole('button',{name:'Calendar',exact:true}).click();await expect(page.locator('.calendar-cell')).toHaveCount(42);await page.screenshot({path:path.join(root,'calendar.png'),fullPage:true});
  await nav.getByRole('button',{name:'Notes',exact:true}).click();await page.getByRole('button',{name:'New note',exact:true}).click();await page.getByLabel('Note title').fill('Workspace smoke note');await page.getByLabel('Note body').fill('This persists locally.');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();expect(JSON.parse(fs.readFileSync(path.join(root,'notes.json'),'utf8'))[0].body).toBe('This persists locally.');
  await nav.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Add account',exact:true}).click();await expect(page.getByText('This provider\u2019s OAuth application is not configured.',{exact:false})).toBeVisible();await page.getByLabel('Provider',{exact:true}).selectOption('yahoo');await expect(page.getByText('Yahoo mail and calendar scopes are restricted.',{exact:false})).toBeVisible();await expect(page.getByRole('button',{name:'Connect account',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Close account setup',exact:true}).click();
  await nav.getByRole('button',{name:'Recording studio',exact:true}).click();
  // Reproduce the user's order: heavy diagnostics imports finish before streaming starts.
  await nav.getByRole('button',{name:'System',exact:true}).click();
  await expect(page.locator('.system-row').filter({hasText:'sherpa-onnx'})).toBeVisible({timeout:180000});
  await nav.getByRole('button',{name:'Recording studio',exact:true}).click();
  if(cold)expect(fs.existsSync(path.join(root,'streaming-models'))).toBe(false);
  const start=async(name)=>{await page.getByRole('button',{name:'New recording',exact:true}).first().click();await page.getByLabel('Session name').fill(name);await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(page.getByRole('dialog',{name:'New recording'})).toHaveCount(0,{timeout:cold?900000:90000});};
  await start('Session one');await expect(page.getByText('Listening for speech…')).toBeVisible();
  await start('Session two');await expect(page.locator('.studio-strip')).toContainText('2 active sessions');
  await expect.poll(()=>page.locator('.live-transcript').innerText(),{timeout:30000}).toMatch(/YELLOW|LAMPS|LIGHT|QUARTER/i);
  await page.screenshot({path:path.join(root,'studio.png'),fullPage:true});
  await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.locator('.studio-strip')).toContainText('1 active sessions',{timeout:ai?120000:30000});
  await page.locator('.recording-row').filter({hasText:'Session one'}).click();await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.locator('.studio-strip')).toContainText('0 active sessions',{timeout:ai?120000:30000});
  const recordings=JSON.parse(fs.readFileSync(path.join(root,'recordings.json'),'utf8'));expect(recordings).toHaveLength(2);for(const recording of recordings){expect(recording.status).toBe('completed');expect(fs.statSync(recording.path).size).toBeGreaterThan(1000);expect(recording.segments.length).toBeGreaterThan(0);expect(recording.error).toBeUndefined();if(ai){expect(recording.notes.length).toBeGreaterThan(10);expect(JSON.parse(fs.readFileSync(path.join(root,'notes.json'))).some(n=>n.recordingId===recording.id)).toBe(true);}expect(fs.existsSync(recording.path.replace(/\.webm$/,'.transcript.txt'))).toBe(true);}console.log('Streaming startup:',{cold,providers:recordings.map(r=>r.liveProvider),warnings:recordings.map(r=>r.warning)});
  const sources=await page.evaluate(()=>window.desktop.captureSources());expect(sources.some(s=>s.kind==='screen')).toBe(true);
  // Capture only a purpose-made fixture window, never the user's desktop.
  await app.evaluate(async({BrowserWindow})=>{globalThis.captureFixture=new BrowserWindow({width:600,height:400,title:'Capture verification fixture',webPreferences:{nodeIntegration:false,contextIsolation:true}});await globalThis.captureFixture.loadURL('data:text/html,<title>Capture verification fixture</title><body style="background:lavender;font:32px sans-serif;padding:40px">Workfolio capture verification</body>');});
  await page.getByRole('button',{name:'New recording',exact:true}).first().click();await page.getByLabel('Session name').fill('Screen fixture');await page.getByLabel('Screen',{exact:true}).check();await page.getByRole('button',{name:'Window',exact:true}).click();await page.locator('.capture-source-grid').getByRole('button',{name:'Capture verification fixture'}).click();await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(page.getByRole('dialog',{name:'New recording'})).toHaveCount(0,{timeout:60000});await expect.poll(()=>page.evaluate(async()=>{const r=(await window.desktop.recordings())[0];return r?.status==='recording';})).toBe(true);
  await expect.poll(()=>fs.statSync(JSON.parse(fs.readFileSync(path.join(root,'recordings.json'),'utf8'))[0].path).size).toBeGreaterThan(1000);
  await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.locator('.studio-strip')).toContainText('0 active sessions',{timeout:ai?120000:30000});const screen=JSON.parse(fs.readFileSync(path.join(root,'recordings.json'),'utf8'))[0];if(ai){expect(screen.notes.length).toBeGreaterThan(10);expect(JSON.parse(fs.readFileSync(path.join(root,'notes.json'))).some(n=>n.recordingId===screen.id)).toBe(true);}const screenMedia=await page.evaluate(async file=>(await window.desktop.addFiles([file]))[0],screen.path);expect(screenMedia.mediaType).toBe('video');expect(screenMedia.videoCodec).toBeTruthy();
  if(ai){await expect(page.locator('.notes-preview .markdown-content')).toBeVisible();expect(await page.locator('.notes-preview .markdown-content').evaluate(e=>e.querySelectorAll('h1,h2,h3,strong,ul,ol').length)).toBeGreaterThan(0);await page.screenshot({path:path.join(root,'recording-notes.png'),fullPage:true});}
  await app.evaluate(()=>globalThis.captureFixture.destroy());
  expect(errors).toEqual([]);await expect(page.getByRole('alert')).toHaveCount(0);
  console.log('PASS: new workspace, mail/calendar setup, durable notes, real AudioWorklet + fake microphone + two independent streaming recordings, fixture-window video capture, saved media and transcripts. Artifacts:',root);
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
