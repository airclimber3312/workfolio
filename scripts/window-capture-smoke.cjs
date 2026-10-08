const {_electron:electron,chromium,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','window-capture-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,recordMicrophone:false,recordSystemAudio:false,recordSourceAudio:true,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root,TRANSCRIBER_CAPTURE_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...executable?{executablePath:path.resolve(executable),args:['--user-data-dir='+root]}:{args:['.']},env});let browser;
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();
  expect((await page.evaluate(()=>window.desktop.captureSources())).filter(s=>s.kind==='window'&&!s.id.startsWith('browser:'))).toEqual([]);
  browser=await chromium.launch({channel:'chrome',headless:false,args:['--autoplay-policy=no-user-gesture-required']});
  await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();
  await page.getByRole('button',{name:'New recording',exact:true}).first().click();
  for(const [tab,label] of [['Window','Window audio'],['Chrome tab','Tab audio']]){
   await page.getByRole('button',{name:tab,exact:true}).click();await expect(page.getByLabel('System audio',{exact:true})).not.toBeChecked();await expect(page.getByLabel(label,{exact:true})).toBeChecked();
   await page.getByLabel('System audio',{exact:true}).check();await expect(page.getByLabel(label,{exact:true})).not.toBeChecked();await page.getByLabel(label,{exact:true}).check();await expect(page.getByLabel('System audio',{exact:true})).not.toBeChecked();
  }
  await page.getByLabel('Close recording setup').click();
  for(const scenario of [{sharedAudio:false,recordAudio:false},{sharedAudio:true,recordAudio:true},{sharedAudio:true,recordAudio:false}]){
   await page.getByRole('button',{name:'New recording',exact:true}).first().click();await page.getByRole('button',{name:'Window',exact:true}).click();
   await expect(page.locator('.capture-source-grid button')).toHaveCount(0);
   await expect(page.getByRole('button',{name:'Choose window',exact:true})).toHaveCount(1);
   await expect(page.getByRole('button',{name:'Choose window in browser',exact:true})).toHaveCount(0);
   // Use the real app button; test mode returns its browser URL without opening the user's browser.
   await app.evaluate(({ipcMain})=>{const handler=ipcMain._invokeHandlers.get('capture:browser:open');ipcMain._invokeHandlers.set('capture:browser:open',async(...args)=>{global.captureTestUrl=await handler(...args);return global.captureTestUrl;});});
   await page.getByRole('button',{name:'Choose window',exact:true}).click();
   const url=await app.evaluate(()=>global.captureTestUrl);expect(new URL(url).searchParams.get('audio')).toBe('true');
   const helper=await browser.newPage();await helper.goto(url);
   // A purpose-made window stream exercises browser metadata, actual WebRTC audio and saved media.
   await helper.evaluate(sharedAudio=>{navigator.mediaDevices.getDisplayMedia=async constraints=>{
    if(!constraints.audio||constraints.systemAudio!=='exclude'||constraints.windowAudio!=='window')throw new Error('Window-only audio must always be offered by the picker.');
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
    const draw=()=>{const context=canvas.getContext('2d');context.fillStyle='lavender';context.fillRect(0,0,640,360);context.fillStyle='black';context.font='30px sans-serif';context.fillText('Window capture fixture '+Date.now(),20,70);};draw();window.fixtureTimer=setInterval(draw,50);
    const stream=canvas.captureStream(20),track=stream.getVideoTracks()[0],settings=track.getSettings.bind(track);track.getSettings=()=>({...settings(),displaySurface:'window'});
    if(sharedAudio){const context=new AudioContext(),tone=context.createOscillator(),gain=context.createGain(),destination=context.createMediaStreamDestination();window.fixtureAudio=context;tone.frequency.value=440;gain.gain.value=.1;tone.connect(gain).connect(destination);tone.start();await context.resume();stream.addTrack(destination.stream.getAudioTracks()[0]);}
    return stream;
   };},scenario.sharedAudio);
   await helper.getByRole('button',{name:'Choose window',exact:true}).click();await expect(helper.locator('#status')).toContainText('Shared source ready');
   await expect(page.locator('.capture-source-grid button')).toHaveCount(1);await page.locator('.capture-source-grid button').click();
   const audio=page.getByLabel('Window audio',{exact:true});await expect(audio).toBeChecked({checked:scenario.sharedAudio});
   if(!scenario.recordAudio&&scenario.sharedAudio)await audio.uncheck();
   if(!scenario.recordAudio){await expect(page.getByLabel('Live transcription',{exact:true})).not.toBeChecked();await expect(page.getByLabel('Live transcription',{exact:true})).toBeDisabled();}
   else await page.getByLabel('Live transcription',{exact:true}).uncheck();
   await expect(page.getByRole('button',{name:'Start recording',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(page.getByRole('dialog',{name:'New recording'})).toHaveCount(0,{timeout:45000});
   await expect.poll(()=>fs.statSync(JSON.parse(fs.readFileSync(path.join(root,'recordings.json')))[0].path).size).toBeGreaterThan(1000);await page.waitForTimeout(1000);
   await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.locator('.studio-strip')).toContainText('0 active sessions');
   const recording=JSON.parse(fs.readFileSync(path.join(root,'recordings.json')))[0];expect(recording.options.sourceId).toMatch(/^browser:/);expect(recording.options.sourceAudio).toBe(scenario.recordAudio);expect(recording.error).toBeUndefined();
   const media=JSON.parse(execFileSync(path.resolve('resources/ffmpeg/ffprobe.exe'),['-v','error','-show_streams','-of','json',recording.path],{encoding:'utf8'}));expect(media.streams.some(s=>s.codec_type==='video')).toBe(true);expect(media.streams.some(s=>s.codec_type==='audio')).toBe(scenario.recordAudio);
   if(scenario.recordAudio){const pcm=execFileSync(path.resolve('resources/ffmpeg/ffmpeg.exe'),['-v','error','-i',recording.path,'-vn','-ar','16000','-ac','1','-f','s16le','pipe:1']);let sum=0;for(let i=0;i+1<pcm.length;i+=2)sum+=pcm.readInt16LE(i)**2;expect(Math.sqrt(sum/(pcm.length/2))).toBeGreaterThan(100);}
   await helper.close();
  }
  console.log('PASS: one Window picker; browser-unchecked audio and app-disabled audio save video only; enabled scoped window audio saves a non-silent audio track.');
 }finally{await browser?.close();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
