// Synthetic devices, real Chromium MediaRecorder, real recording IPC and SQLite.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','recording-pause-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  expect(await app.evaluate(({app})=>app.getLocale())).toBe('en-US');
  const page=await app.firstWindow();page.setDefaultTimeout(15000);await expect(page.getByRole('navigation')).toBeVisible();
  await page.evaluate(()=>{
   window.testInputs=[];
   navigator.mediaDevices.getUserMedia=async()=>{
    const context=new AudioContext(),osc=context.createOscillator(),out=context.createMediaStreamDestination();
    osc.frequency.value=440;osc.connect(out);osc.start();window.testInputs.push({context,osc,stream:out.stream});return out.stream;
   };
   navigator.mediaDevices.getDisplayMedia=async()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');
    setInterval(()=>{ctx.fillStyle=Date.now()%1000<500?'red':'blue';ctx.fillRect(0,0,320,180);},40);return canvas.captureStream(25);
   };
  });
  await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();
  const run=async(screen,stopPaused)=>{
   await page.getByRole('button',{name:screen?'New recording':'Record audio',exact:true}).first().click();
   const modal=page.getByRole('dialog',{name:'New recording'});
   await modal.getByLabel('Session name',{exact:true}).fill(screen?'Paused video':'Paused audio');
   await modal.getByText('System audio',{exact:true}).locator('..').getByRole('checkbox').uncheck();
   await modal.getByText('Microphone',{exact:true}).locator('..').getByRole('checkbox').check();
   const live=modal.getByRole('checkbox',{name:'Live transcription',exact:true});if(await live.isChecked())await live.uncheck();
   if(screen){await expect(modal.locator('.capture-source-grid button').first()).toBeVisible();await modal.locator('.capture-source-grid button').first().click();}
   await modal.getByRole('button',{name:'Start recording',exact:true}).click();await expect(modal).not.toBeVisible();
   await page.waitForTimeout(1250);const toolbar=app.windows().find(window=>window!==page);await expect(toolbar.getByRole('button')).toHaveCount(4);expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getSize()[0]===164).isAlwaysOnTop())).toBe(true);await toolbar.getByRole('button',{name:'Pause',exact:true}).click();
   await expect(page.getByRole('button',{name:'Resume recording',exact:true})).toBeEnabled();
   const paused=(await page.evaluate(()=>window.desktop.recordings()))[0];expect(paused.pausedAt).toBeGreaterThan(paused.createdAt);
   await page.evaluate(()=>window.testInputs.at(-1).osc.frequency.value=1700);await page.waitForTimeout(1700);
   if(!stopPaused){await page.evaluate(()=>window.testInputs.at(-1).osc.frequency.value=440);await toolbar.getByRole('button',{name:'Resume',exact:true}).click();await expect(page.getByRole('button',{name:'Pause recording',exact:true})).toBeEnabled();await page.waitForTimeout(1500);}
   await toolbar.getByRole('button',{name:'Stop',exact:true}).click();await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toHaveCount(0);
   await expect.poll(async()=>(await page.evaluate(()=>window.desktop.recordings()))[0].status).toBe('completed');
   const saved=(await page.evaluate(()=>window.desktop.recordings()))[0];expect(saved.status).toBe('completed');expect(saved.pausedAt).toBeUndefined();expect(saved.pausedDuration).toBeGreaterThanOrEqual(1600);
   return saved;
  };
  // Decode rather than trusting a WebM container's declared duration.
  const decode=saved=>execFileSync(path.resolve('resources/ffmpeg/ffmpeg.exe'),['-v','error','-i',saved.path,'-vn','-ac','1','-ar','16000','-f','f32le','pipe:1'],{maxBuffer:4*1024*1024});
  const audio=await run(false,false),pcm=decode(audio);expect(pcm.length/4/16000).toBeGreaterThan(2);expect(pcm.length/4/16000).toBeLessThan(3.5);
  const samples=new Float32Array(pcm.buffer,pcm.byteOffset,pcm.length/4);
  let high=0,low=0;for(let start=0;start+1600<samples.length;start+=1600){for(const [hz,target] of [[440,'low'],[1700,'high']]){let real=0,imag=0;for(let i=0;i<1600;i++){real+=samples[start+i]*Math.cos(2*Math.PI*hz*i/16000);imag+=samples[start+i]*Math.sin(2*Math.PI*hz*i/16000);}const power=real*real+imag*imag;if(target==='low')low+=power;else high+=power;}}
  expect(high/low).toBeLessThan(0.01);
  const video=await run(true,true);expect(decode(video).length/4/16000).toBeLessThan(2.5);
  const probe=saved=>JSON.parse(execFileSync(path.resolve('resources/ffmpeg/ffprobe.exe'),['-v','error','-show_streams','-of','json',saved.path],{encoding:'utf8'}));
  expect(probe(audio).streams.map(stream=>stream.codec_type)).toEqual(['audio']);
  expect(probe(video).streams.map(stream=>stream.codec_type).sort()).toEqual(['audio','video']);
  expect(fs.statSync(video.path).size).toBeGreaterThan(1000);

  await page.evaluate(()=>{
   navigator.mediaDevices.getDisplayMedia=async()=>{
    const context=new AudioContext(),tone=context.createOscillator(),output=context.createMediaStreamDestination();
    tone.frequency.value=660;tone.connect(output);tone.start();
    window.testSystemAudio={context,tone};
    return output.stream;
   };
   const setTimeout=window.setTimeout.bind(window);
   window.setTimeout=(callback,delay,...args)=>{
    if(delay===60000)window.expireRecordingTimer=()=>callback(...args);
    return setTimeout(callback,delay,...args);
   };
  });
  await page.getByRole('button',{name:'Record audio',exact:true}).click();
  const timed=page.getByRole('dialog',{name:'New recording'});
  await timed.getByLabel('Session name',{exact:true}).fill('Timed mix');
  const timer=timed.getByRole('spinbutton',{name:/Stop after/});
  const start=timed.getByRole('button',{name:'Start recording',exact:true});
  await timer.fill('0');await expect(start).toBeDisabled();
  await timer.fill('1');
  const live=timed.getByRole('checkbox',{name:'Live transcription',exact:true});if(await live.isChecked())await live.uncheck();
  await start.click();await expect(timed).not.toBeVisible();
  await expect(page.getByText(/Auto-stop in /)).toBeVisible();
  const toolbar=app.windows().find(window=>window!==page);
  await page.waitForTimeout(1000);
  await toolbar.getByRole('button',{name:'Mute microphone',exact:true}).click();
  const unmute=page.getByRole('button',{name:'Unmute microphone',exact:true});
  await expect(unmute).toBeEnabled();
  expect(await page.evaluate(()=>window.testInputs.at(-1).stream.getAudioTracks()[0].enabled)).toBe(false);
  await page.waitForTimeout(1500);
  await unmute.click();
  await expect(toolbar.getByRole('button',{name:'Mute microphone',exact:true})).toBeEnabled();
  expect(await page.evaluate(()=>window.testInputs.at(-1).stream.getAudioTracks()[0].enabled)).toBe(true);
  await page.waitForTimeout(1000);
  await toolbar.getByRole('button',{name:'Pause',exact:true}).click();
  await expect(page.getByRole('button',{name:'Resume recording',exact:true})).toBeEnabled();
  await page.evaluate(()=>window.expireRecordingTimer());
  await expect.poll(async()=>(await page.evaluate(()=>window.desktop.recordings()))[0].status).toBe('completed');
  const mixed=(await page.evaluate(()=>window.desktop.recordings()))[0];
  expect(mixed).toMatchObject({status:'completed',options:{stopAfterMinutes:1}});
  const mixedPcm=decode(mixed),mix=new Float32Array(mixedPcm.buffer,mixedPcm.byteOffset,mixedPcm.length/4);
  const tonePower=(startSecond,hz)=>{
   let real=0,imaginary=0;
   const startSample=Math.floor(startSecond*16000);
   for(let i=0;i<3200;i++){
    const sample=mix[startSample+i],angle=2*Math.PI*hz*i/16000;
    real+=sample*Math.cos(angle);imaginary+=sample*Math.sin(angle);
   }
   return real**2+imaginary**2;
  };
  expect(tonePower(0.5,440)).toBeGreaterThan(1000);
  expect(tonePower(1.5,440)).toBeLessThan(tonePower(0.5,440)*0.01);
  expect(tonePower(1.5,660)).toBeGreaterThan(1000);
  expect(tonePower(mix.length/16000-0.3,440)).toBeGreaterThan(1000);
  console.log('PASS: audio and video pause/resume, auto-stop while paused, and mute/unmute with system audio preserved in the saved file.');
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
