// Run after npm run build. Uses the production service worker and an isolated local workspace.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {WorkspaceDatabase}=require('../dist-electron/electron/infrastructure/database');
const {profileSchema,applicationSchema}=require('../dist-electron/shared/career');
const {defaults}=require('../dist-electron/shared/schema');
(async()=>{
 const root=path.resolve('test-results','career-worker-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const settings={...defaults,debug:true,recordingLiveCaptions:false,autoNotes:false,recordingDirectory:path.join(root,'recordings')};
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(settings));
 const db=new WorkspaceDatabase(root);db.setSettings(settings);
 const profile=profileSchema.parse({id:randomUUID(),name:'Worker load test',sheetId:'ExampleSheet12345678901234567890',createdAt:1,updatedAt:1});
 const ids=[],count=8000;
 db.transaction(()=>{
  db.connection.prepare('INSERT INTO career_profiles(id,data) VALUES(?,?)').run(profile.id,JSON.stringify(profile));
  const insert=db.connection.prepare('INSERT INTO career_applications(id,profile_id,data) VALUES(?,?,?)');
  for(let i=0;i<count;i++){
   const app=applicationSchema.parse({id:randomUUID(),profileId:profile.id,title:'Engineer '+i,company:'Company '+i,url:'https://example.com/'+i,date:'2026-10-26',description:'Verified job text. '.repeat(500),createdAt:i+1,updatedAt:i+1,sheetRow:i+3});ids.push(app.id);insert.run(app.id,profile.id,JSON.stringify(app));
  }
  db.connection.prepare('INSERT INTO career_settings(key,data) VALUES(?,?)').run('native-sheet:'+profile.id,JSON.stringify({sourceSheetId:profile.sheetId,applicationIds:ids,titles:{Links:'Links','Links - old':'Links - old',Info:'Info',Overview:'Overview',Blacklist:'Blacklist'},overview:[],loadedAt:1,redCount:0,commonDiffers:false,revision:'test',rowValues:{}}));
 });db.close();
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env,timeout:60000});
 try{
  const page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
  await app.evaluate(()=>{globalThis.workerHeartbeat={max:0,last:performance.now(),ticks:0};globalThis.workerTimer=setInterval(()=>{const v=globalThis.workerHeartbeat,now=performance.now();v.max=Math.max(v.max,now-v.last);v.last=now;v.ticks++;},5);});
  const start=Date.now();
  const result=await page.evaluate(async id=>{
   const values=await Promise.all(Array.from({length:3},()=>window.desktop.careerSnapshot(id)));
   return values.map(value=>({count:value.applications.length,emptyDescriptions:value.applications.every(a=>!a.description)}));
  },profile.id);
  expect(result.every(r=>r.count===count&&r.emptyDescriptions)).toBe(true);
  const heartbeat=await app.evaluate(()=>{clearInterval(globalThis.workerTimer);return globalThis.workerHeartbeat;});
  expect(heartbeat.ticks).toBeGreaterThan(2);
  expect(heartbeat.max).toBeLessThan(250);
  const syncError=await page.evaluate(async id=>{try{await window.desktop.careerSyncDate(id,'2026-10-26');return '';}catch(error){return error.message;}},profile.id);
  expect(syncError).toContain('service-account');
  await expect.poll(()=>page.evaluate(async()=>(await window.desktop.bootstrap()).logs.some(entry=>entry.level==='debug'&&entry.message.includes('DATE SYNC START')))).toBe(true);
  // OS encryption is performed through the bounded host bridge, never by Node-only substitutes.
  await page.evaluate(async()=>{await window.desktop.careerConfig({model:'test-model',poeKey:'isolated-test-key'});});
  await app.evaluate(({app})=>{
   const require=process.mainModule.require.bind(process.mainModule),path=require('node:path');
   const {WorkspaceDatabase}=require(path.join(app.getAppPath(),'dist-electron/electron/infrastructure/database'));
   const {CareerRepository}=require(path.join(app.getAppPath(),'dist-electron/electron/features/career/repository'));
   const db=new WorkspaceDatabase(app.getPath('userData')),repo=new CareerRepository(db),p=repo.profiles()[0];repo.saveProfile(p,{ssn:'123450059'});db.close();
  });
  const secret=await page.evaluate(id=>window.desktop.careerReadPrivate(id),profile.id);expect(secret.ssn).toBe('123450059');
  const recording=await page.evaluate(()=>window.desktop.beginRecording({name:'Captions disabled test',screen:false,microphone:true,systemAudio:false,sourceAudio:false,transcribe:true,notes:true}));
  expect(recording.options.transcribe).toBe(false);expect(recording.options.notes).toBe(false);expect(recording.liveProvider).toBeUndefined();
  await page.evaluate(id=>window.desktop.finishRecording(id),recording.id);
  await page.getByRole("navigation").getByRole("button",{name:"Settings",exact:true}).click();
  await page.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Recording",exact:true}).click();
  const captions=page.getByRole("checkbox",{name:"Enable live captions for recordings",exact:true});
  await expect(captions).not.toBeChecked();
  await captions.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(root,"recording-captions-setting.png")});
  await captions.check();
  await expect.poll(()=>page.evaluate(async()=>(await window.desktop.bootstrap()).settings.recordingLiveCaptions)).toBe(true);
  await captions.uncheck();
  await expect.poll(()=>page.evaluate(async()=>(await window.desktop.bootstrap()).settings.recordingLiveCaptions)).toBe(false);
  console.log(`PASS: production career worker read ${count} cached jobs three times in ${Date.now()-start}ms; main-thread maximum heartbeat gap ${Math.round(heartbeat.max)}ms. OS encryption bridge and recording caption disable passed.`);
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
