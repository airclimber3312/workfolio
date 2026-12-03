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
 const fixtures=JSON.parse(fs.readFileSync(path.join(root,'jobs.json'),'utf8'));
 for(const [index,name,content] of [[1,'Empty.webm',''],[2,'Unplayable.webm','invalid video bytes']]){
  const source=path.join(root,name),fixtureKey=String(index+1).repeat(64);fs.writeFileSync(source,content);fs.mkdirSync(path.join(root,'cache',fixtureKey),{recursive:true});
  fs.writeFileSync(path.join(root,'cache',fixtureKey,'final.json'),JSON.stringify({file:source,duration:6,model:'tiny',language:'en',speakers:{},segments:[{start:0,end:6,text:'Saved text remains available'}]}));
  fixtures.push({...fixtures[0],id:`82000000-0000-4000-8000-${String(index).padStart(12,'0')}`,cacheKey:fixtureKey,media:{...fixtures[0].media,path:source,name}});
 }
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(fixtures));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Transcript',exact:true}).click();await page.locator('.transcript-job-list [role=option]').first().click();
  const video=page.locator('video');await expect.poll(()=>video.evaluate(node=>node.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(async node=>{await node.play();node.pause();node.currentTime=0;});
  const compact=await video.boundingBox();expect(compact.width).toBeLessThanOrEqual(480);expect(compact.height).toBeLessThanOrEqual(270);
  await page.getByRole('button',{name:'Expand video',exact:true}).click();expect((await video.boundingBox()).height).toBeGreaterThan(compact.height);await page.getByRole('button',{name:'Small video',exact:true}).click();
  await page.getByRole('button',{name:'Fullscreen video',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true);
  const overlay=()=>app.windows().find(window=>window!==page);
  await expect.poll(()=>app.windows().length).toBe(2);await expect(overlay().locator('#caption')).toHaveText('Speaker: Opening caption');
  expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.getTitle()==='Transcript captions').isAlwaysOnTop())).toBe(true);
  await video.evaluate(node=>{node.currentTime=4;node.dispatchEvent(new Event('timeupdate'));});await expect(overlay().locator('#caption')).toHaveText('Second caption');
  const long=await page.evaluate(id=>window.desktop.transcript(id),id);long.segments[1].text=('A longer caption should remain readable without scrolling. ').repeat(35);
  await page.evaluate(async({id,long,settings})=>{await window.desktop.saveTranscript(id,long);await window.desktop.saveSettings({...settings,captionFontSize:32});},{id,long,settings});
  await expect.poll(()=>app.windows().length).toBe(2);await expect(overlay().locator('#caption')).not.toBeEmpty();
  const firstPage=await overlay().locator('#caption').textContent();expect(firstPage.length).toBeLessThan(long.segments[1].text.length);
  const geometry=await overlay().locator('#caption').evaluate(node=>({scroll:node.scrollHeight,client:node.clientHeight,width:node.scrollWidth,box:node.clientWidth,body:document.body.scrollHeight,height:innerHeight,background:getComputedStyle(node).backgroundColor}));
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.client);expect(geometry.width).toBeLessThanOrEqual(geometry.box);expect(geometry.body).toBeLessThanOrEqual(geometry.height);expect(Number(geometry.background.match(/([\d.]+)\)$/)[1])).toBeLessThan(.55);
  await video.evaluate(node=>{node.currentTime=5;node.dispatchEvent(new Event('timeupdate'));});await expect.poll(()=>overlay().locator('#caption').textContent()).not.toBe(firstPage);
  await overlay().screenshot({path:path.join(root,'captions.png')});

  const aligned=long.segments[1];
  aligned.words=[
   ...Array.from({length:24},(_,i)=>({word:'early',start:3+i*0.005})),
   ...Array.from({length:20},(_,i)=>({word:'middle',start:3.2+i*0.01})),
   ...Array.from({length:20},(_,i)=>({word:'ending',start:5.5+i*0.01})),
  ];
  aligned.text=aligned.words.map(word=>word.word).join(' ');
  await page.evaluate(async({id,long})=>window.desktop.saveTranscript(id,long),{id,long});
  const seek=time=>video.evaluate((node,time)=>{node.currentTime=time;node.dispatchEvent(new Event('timeupdate'));},time);
  await seek(3.55);
  await expect(overlay().locator('#caption')).toContainText('middle');
  await seek(5.9);
  await expect(overlay().locator('#caption')).toContainText('ending');
  await seek(3.05);
  await expect(overlay().locator('#caption')).toContainText('early');

  await page.evaluate(()=>document.exitFullscreen());await expect.poll(()=>app.windows().length).toBe(1);
  await page.evaluate(settings=>window.desktop.saveSettings(settings),{...settings,fullscreenCaptions:false});await page.getByRole('button',{name:'Fullscreen video',exact:true}).click();await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true);expect(app.windows()).toHaveLength(1);await page.evaluate(()=>document.exitFullscreen());
  // The dialog selects a renamed source; transcript identity/text/tags remain unchanged.
  fs.renameSync(original,moved);await page.getByRole('navigation').getByRole('button',{name:'Overview',exact:true}).click();await page.getByRole('navigation').getByRole('button',{name:'Transcript',exact:true}).click();await expect(video).toHaveCount(0);await expect(page.getByRole('alert').filter({hasText:'could not be found'})).toBeVisible();await expect(page.getByRole('button',{name:'Fullscreen video',exact:true})).toHaveCount(0);await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},moved);
  await page.getByRole('button',{name:'Locate media',exact:true}).click();await expect(page.locator('.transcript-media-path')).toHaveText(moved,{timeout:60000});await expect.poll(()=>video.evaluate(node=>node.readyState),{timeout:60000}).toBeGreaterThanOrEqual(2);
  await video.evaluate(async node=>{await node.play();node.pause();});
  const saved=readProfile(root,'jobs')[0];expect(saved.id).toBe(id);expect(saved.media.path).toBe(moved);expect(saved.tags).toEqual(['meeting']);expect((await page.evaluate(id=>window.desktop.transcript(id),id)).segments[0].text).toBe('Opening caption');
  await page.getByRole('textbox',{name:'Transcript segment 1'}).fill('Edited after relink');await page.getByRole('button',{name:'Save edits',exact:true}).click();expect((await page.evaluate(id=>window.desktop.transcript(id),id)).segments[0].text).toBe('Edited after relink');
  const persisted=readProfile(root,'jobs')[0];expect(persisted.media.path).toBe(moved);await page.locator('.transcript-editor').screenshot({path:path.join(root,'compact-player.png')});
  for(const name of ['Empty.webm','Unplayable.webm']){
   await page.locator('.transcript-job-list [role=option]').filter({hasText:name}).click();await expect(video).toHaveCount(0);
   await expect(page.getByRole('alert').filter({hasText:name==='Empty.webm'?'file is empty':'could not be played'})).toBeVisible();
   await expect(page.getByRole('textbox',{name:'Transcript segment 1'})).toHaveText('Saved text remains available');
   await expect(page.getByRole('button',{name:'Fullscreen video',exact:true})).toHaveCount(0);
  }
  console.log('PASS: compact/expanded video, actual HTML fullscreen, topmost captions and seek synchronization, overlay cleanup/setting, relink persistence, retained identity/text/tags and editable transcript after relink. '+root);
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
