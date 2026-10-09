const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {defaults}=require('../dist-electron/shared/schema.js');
const {readProfile}=require('./test-profile.cjs');
(async()=>{
 const root=path.resolve('test-results','playback-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const id='82000000-0000-4000-8000-000000000000',key='a'.repeat(64),original=path.join(root,'Original.webm'),moved=path.join(root,'Renamed.webm');
 execFileSync(path.resolve('resources/ffmpeg/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=640x360:r=15','-f','lavfi','-i','sine=frequency=440:sample_rate=16000','-t','6','-c:v','libvpx','-pix_fmt','yuv420p','-c:a','libopus',original],{windowsHide:true});
 const settings={...defaults,theme:'dark',outputDirectory:root,recordingDirectory:root,fullscreenCaptions:true};
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(settings));
 fs.mkdirSync(path.join(root,'cache',key),{recursive:true});fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file:original,duration:6,model:'tiny',language:'en',speakers:{A:'Speaker'},segments:[{start:0,end:3,text:'Opening caption',speaker:'A'},{start:3,end:6,text:'Second caption'}]}));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([{id,cacheKey:key,media:{path:original,name:'Original.webm',mediaType:'video',size:fs.statSync(original).size,duration:6},settings,state:'Completed',createdAt:Date.now(),endedAt:Date.now(),outputs:[],tags:['meeting'],progress:1,stage:'Done',message:'Done'}]));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Transcript',exact:true}).click();await page.locator('.transcript-job-list [role=option]').click();
  const video=page.locator('video');await expect.poll(()=>video.evaluate(node=>node.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(async node=>{await node.play();node.pause();node.currentTime=0;});
  const compact=await video.boundingBox();expect(compact.width).toBeLessThanOrEqual(480);expect(compact.height).toBeLessThanOrEqual(270);
  await page.getByRole('button',{name:'Expand video',exact:true}).click();expect((await video.boundingBox()).height).toBeGreaterThan(compact.height);await page.getByRole('button',{name:'Small video',exact:true}).click();
  await page.getByRole('button',{name:'Fullscreen video',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true);
  const overlay=()=>app.windows().find(window=>window!==page);
  await expect.poll(()=>app.windows().length).toBe(2);await expect(overlay().locator('#caption')).toHaveText('Speaker: Opening caption');
  expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getTitle()==='Transcript captions').isAlwaysOnTop())).toBe(true);
  await video.evaluate(node=>{node.currentTime=4;node.dispatchEvent(new Event('timeupdate'));});await expect(overlay().locator('#caption')).toHaveText('Second caption');
  await overlay().screenshot({path:path.join(root,'captions.png')});
  await page.evaluate(()=>document.exitFullscreen());await expect.poll(()=>app.windows().length).toBe(1);
  await page.evaluate(settings=>window.desktop.saveSettings(settings),{...settings,fullscreenCaptions:false});await page.getByRole('button',{name:'Fullscreen video',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true);expect(app.windows()).toHaveLength(1);await page.evaluate(()=>document.exitFullscreen());
  // The dialog selects a renamed source; transcript identity/text/tags remain unchanged.
  fs.renameSync(original,moved);await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},moved);
  await page.getByRole('button',{name:'Locate media',exact:true}).click();await expect(page.locator('.media-source span')).toHaveText(moved,{timeout:60000});await expect.poll(()=>video.evaluate(node=>node.readyState),{timeout:60000}).toBeGreaterThanOrEqual(2);
  await video.evaluate(async node=>{await node.play();node.pause();});
  const saved=readProfile(root,'jobs')[0];expect(saved.id).toBe(id);expect(saved.media.path).toBe(moved);expect(saved.tags).toEqual(['meeting']);expect((await page.evaluate(id=>window.desktop.transcript(id),id)).segments[0].text).toBe('Opening caption');
  await page.getByRole('textbox',{name:'Transcript segment 1'}).fill('Edited after relink');await page.getByRole('button',{name:'Save edits',exact:true}).click();expect((await page.evaluate(id=>window.desktop.transcript(id),id)).segments[0].text).toBe('Edited after relink');
  const persisted=readProfile(root,'jobs')[0];expect(persisted.media.path).toBe(moved);await page.locator('.transcript-editor').screenshot({path:path.join(root,'compact-player.png')});
  console.log('PASS: compact/expanded video, actual HTML fullscreen, topmost captions and seek synchronization, overlay cleanup/setting, relink persistence, retained identity/text/tags and editable transcript after relink. '+root);
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
