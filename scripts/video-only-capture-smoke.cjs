const {_electron:electron,chromium,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','video-only-'+Date.now());fs.mkdirSync(root,{recursive:true});fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,recordMicrophone:false,recordSystemAudio:true,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root,TRANSCRIBER_CAPTURE_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;const app=await electron.launch({...executable?{executablePath:path.resolve(executable),args:['--user-data-dir='+root]}:{args:['.']},env});let browser;
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();browser=await chromium.launch({channel:'chrome',headless:false});const helper=await browser.newPage();
  const url=await page.evaluate(()=>window.desktop.openBrowserCapture('window',true));await helper.goto(url);
  // Purpose-made video source reproduces the browser picker returning no audio when unchecked.
  await helper.evaluate(()=>{navigator.mediaDevices.getDisplayMedia=async()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const draw=()=>{const c=canvas.getContext('2d');c.fillStyle='lavender';c.fillRect(0,0,640,360);c.fillStyle='black';c.font='30px sans-serif';c.fillText('Video only capture fixture '+Date.now(),20,70);};draw();window.fixtureTimer=setInterval(draw,50);const stream=canvas.captureStream(20);const track=stream.getVideoTracks()[0],settings=track.getSettings.bind(track);track.getSettings=()=>({...settings(),displaySurface:'window'});return stream;};});
  await helper.getByRole('button',{name:'Choose window',exact:true}).click();await expect(helper.locator('#status')).toContainText('Shared source ready');await expect(helper.locator('#status')).toContainText('without audio');
  await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();await page.getByRole('button',{name:'New recording',exact:true}).first().click();await page.getByRole('button',{name:'Window',exact:true}).click();await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.locator('.capture-source-grid button').filter({hasText:'Video only'}).click();await expect(page.getByLabel('System audio',{exact:true})).not.toBeChecked();await expect(page.getByLabel('Live transcription',{exact:true})).not.toBeChecked();
  await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(page.getByRole('dialog',{name:'New recording'})).toHaveCount(0,{timeout:45000});await expect.poll(()=>fs.statSync(JSON.parse(fs.readFileSync(path.join(root,'recordings.json')))[0].path).size).toBeGreaterThan(1000);await page.getByRole('button',{name:'Stop recording',exact:true}).click();
  const recording=JSON.parse(fs.readFileSync(path.join(root,'recordings.json')))[0];const media=JSON.parse(execFileSync(path.resolve('resources/ffmpeg/ffprobe.exe'),['-v','error','-show_streams','-of','json',recording.path],{encoding:'utf8'}));expect(media.streams.some(s=>s.codec_type==='video')).toBeTruthy();expect(media.streams.some(s=>s.codec_type==='audio')).toBeFalsy();expect(recording.error).toBeUndefined();console.log('PASS: audio requested but unchecked browser share appears, selects, records and saves video with no audio.');
 }finally{await browser?.close();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
