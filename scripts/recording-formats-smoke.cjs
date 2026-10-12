// Real Chromium MediaRecorder -> recording IPC -> FFmpeg -> SQLite -> native file operations.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','recording-formats-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,autoNotes:false,recordingAudioFormat:'flac',recordingVideoFormat:'mp4'}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const executablePath=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...executablePath?{executablePath,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();page.setDefaultTimeout(30000);await expect(page.getByRole('navigation')).toBeVisible();
  await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByLabel('Default video file format',{exact:true})).toHaveValue('mp4');
  await page.getByLabel('Default audio file format',{exact:true}).selectOption('wav');
  await expect.poll(async()=>(await page.evaluate(()=>window.desktop.bootstrap())).settings.recordingAudioFormat).toBe('wav');
  await page.reload();await expect(page.getByRole('navigation')).toBeVisible();
  expect((await page.evaluate(()=>window.desktop.bootstrap())).settings.recordingAudioFormat).toBe('wav');
  await page.evaluate(()=>{
   navigator.mediaDevices.getUserMedia=async()=>{
    const ctx=new AudioContext(),osc=ctx.createOscillator(),out=ctx.createMediaStreamDestination();osc.connect(out);osc.start();
    const track=out.stream.getAudioTracks()[0],stop=track.stop.bind(track);track.stop=()=>{stop();osc.stop();void ctx.close();};return out.stream;
   };
   navigator.mediaDevices.getDisplayMedia=async()=>{
    const canvas=document.createElement('canvas');canvas.width=321;canvas.height=181;const ctx=canvas.getContext('2d');
    const timer=setInterval(()=>{ctx.fillStyle=Date.now()%1000<500?'red':'blue';ctx.fillRect(0,0,321,181);},40);
    const stream=canvas.captureStream(25),track=stream.getVideoTracks()[0],stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop();};return stream;
   };
  });
  await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();
  const probe=file=>JSON.parse(execFileSync(path.resolve('resources/ffmpeg/ffprobe.exe'),['-v','error','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
  const run=async(screen,format,{silent=false,rename=false,fail=false}={})=>{
   await page.getByRole('button',{name:screen?'New recording':'Record audio',exact:true}).first().click();
   const modal=page.getByRole('dialog',{name:'New recording'});
   await expect(modal.getByLabel(screen?'Video file format':'Audio file format',{exact:true})).toHaveValue(screen?'mp4':'wav');
   await expect(modal.locator('.recording-options-grid').getByLabel(screen?'Video file format':'Audio file format',{exact:true})).toBeVisible();
   await modal.getByLabel(screen?'Video file format':'Audio file format',{exact:true}).selectOption(format);
   if(screen&&format==='mp4'&&!silent)await modal.screenshot({path:path.join(root,'format-options.png')});
   await modal.getByLabel('Session name',{exact:true}).fill(`Format ${screen?'video':'audio'} ${format}${silent?' silent':''}${fail?' failure':''}`);
   await modal.getByText('System audio',{exact:true}).locator('..').getByRole('checkbox').uncheck();
   await modal.getByText('Microphone',{exact:true}).locator('..').getByRole('checkbox').setChecked(!silent);
   await modal.getByRole('checkbox',{name:'Live transcription',exact:true}).uncheck();
   await modal.getByRole('checkbox',{name:'AI meeting notes',exact:true}).uncheck();
   if(screen){await expect(modal.locator('.capture-source-grid button').first()).toBeVisible();await modal.locator('.capture-source-grid button').first().click();}
   await modal.getByRole('button',{name:'Start recording',exact:true}).click();await expect(modal).not.toBeVisible();
   const begun=(await page.evaluate(()=>window.desktop.recordings()))[0];
   if(rename){fs.writeFileSync(path.join(root,'Renamed during recording.'+format),'keep');await page.getByLabel('Recording name',{exact:true}).fill('Renamed during recording');await page.getByRole('button',{name:'Rename',exact:true}).click();}
   await page.waitForTimeout(1200);await page.getByRole('button',{name:'Stop recording',exact:true}).click();
   await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toHaveCount(0,{timeout:30000});
   await expect(page.getByRole('status').filter({hasText:/Saving .* recording/})).toHaveCount(0,{timeout:30000});
   const saved=(await page.evaluate(()=>window.desktop.recordings()))[0];expect(saved.id).toBe(begun.id);
   expect(path.extname(saved.path)).toBe(fail?'.webm':'.'+format);expect(fs.statSync(saved.path).size).toBeGreaterThan(100);
   const media=probe(saved.path);expect(media.streams.map(s=>s.codec_type).sort()).toEqual(screen?(silent?['video']:['audio','video']):['audio']);
   if(format!=='webm'&&!fail)expect(Number(media.format.duration)).toBeGreaterThan(0.5);
   if(screen&&format==='mp4'&&!fail)expect(media.streams.find(s=>s.codec_type==='video').codec_name).toBe('h264');
   if(format!=='webm'&&!fail)expect(fs.existsSync(begun.path)).toBe(false);
   if(rename){expect(path.basename(saved.path)).toBe('Renamed during recording (2).'+format);expect(fs.readFileSync(path.join(root,'Renamed during recording.'+format),'utf8')).toBe('keep');}
   if(fail){expect(saved.error).toContain('original WebM is retained');}else expect(saved.error).toBeUndefined();
   console.log('PASS actual recording:',screen?'video':'audio',format,silent?'silent':'',fail?'failure recovery':'');return saved;
  };
  const saved=[];
  for(const format of ['webm','mp3','m4a','wav','flac'])saved.push(await run(false,format));
  for(const format of ['webm','mp4','mkv'])saved.push(await run(true,format,{rename:format==='mp4'}));
  saved.push(await run(true,'mp4',{silent:true}));
  const renamed=await page.evaluate(async id=>window.desktop.renameRecording(id,'Renamed FLAC'),saved[4].id);expect(path.basename(renamed.path)).toBe('Renamed FLAC.flac');saved[4]=renamed;
  await page.evaluate(async exe=>{const state=await window.desktop.bootstrap();await window.desktop.saveSettings({...state.settings,ffmpegPath:exe});},path.resolve('resources/ffmpeg/ffprobe.exe'));
  await page.reload();await expect(page.getByRole('navigation')).toBeVisible();await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();
  // Reload resets injected devices; use the previously captured WebM via IPC to test failed conversion retention.
  const failed=await page.evaluate(async bytes=>{const row=await window.desktop.beginRecording({name:'Conversion failure',screen:false,format:'mp3',microphone:true,systemAudio:false,transcribe:false,notes:false});await window.desktop.appendRecording(row.id,new Uint8Array(bytes));return window.desktop.finishRecording(row.id);},[...fs.readFileSync(saved[0].path)]);
  expect(path.extname(failed.path)).toBe('.webm');expect(failed.error).toContain('original WebM is retained');expect(fs.statSync(failed.path).size).toBeGreaterThan(100);saved.push(failed);
  await page.evaluate(async ids=>window.desktop.deleteRecordings(ids,{deleteMedia:true,deleteTranscript:true}),saved.map(row=>row.id));
  for(const row of saved)expect(fs.existsSync(row.path)).toBe(false);
  expect((await page.evaluate(()=>window.desktop.recordings())).length).toBe(0);
  expect(fs.readdirSync(root).some(name=>name.startsWith('.workfolio-converting-'))).toBe(false);
  console.log('PASS: saved defaults, eight real recording formats, silent MP4, recording rename, collision safety, converted rename/delete, failed conversion retention and temporary-file cleanup.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
