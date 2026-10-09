const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','compact-dates-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const dates=['2026-10-08','2026-10-09','2026-10-09','2026-10-10'],titles=['Product planning and release decisions','Kinaxis daily — automation follow-up and ownership','Architecture review with engineering','Customer feedback and next steps'];
 const stamp=date=>new Date(date+'T12:00:00').getTime(),options={name:'Meeting',screen:true,microphone:true,systemAudio:false,transcribe:true,notes:false};
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,theme:'dark',recordingDirectory:root}));
 const jobs=titles.map((name,i)=>{
  const id=randomUUID(),key=String(i+1).repeat(64),file=path.join(root,name+'.webm');fs.mkdirSync(path.join(root,'cache',key),{recursive:true});
  fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify({file,duration:1,language:'en',model:'tiny',speakers:{},settings:defaults,segments:[{start:0,end:1,text:'Saved conversation '+i}]}));
  return {id,cacheKey:key,media:{path:file,name:name+'.webm',mediaType:'video',size:1,duration:1},createdAt:stamp(dates[i]),state:'Completed',settings:defaults,progress:1,stage:'Done',message:'Done',outputs:[]};
 });
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));
 fs.writeFileSync(path.join(root,'recordings.json'),JSON.stringify(titles.map((name,i)=>({id:randomUUID(),name,path:jobs[i].media.path,createdAt:stamp(dates[i]),endedAt:stamp(dates[i])+60000,status:'completed',options,segments:[{start:0,end:1,text:'Live caption'}],notes:''}))));
 fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify(titles.map((title,i)=>({id:randomUUID(),title,body:'Meeting decisions and follow-up tasks.',updatedAt:stamp(dates[i])}))));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();const nav=name=>page.getByRole('navigation').getByRole('button',{name,exact:true}).click();
  const verify=async(label,rows,heading)=>{
   const input=page.getByLabel('Filter '+label+' by date',{exact:true});await expect(input).toHaveValue('');
   expect(await input.evaluate(node=>!!node.closest('h2'))).toBe(true);
   const bounds=await input.boundingBox();expect(bounds.width).toBeLessThanOrEqual(30);expect(bounds.height).toBeLessThanOrEqual(30);
   await input.fill('2026-10-09');await expect(rows).toHaveCount(2);await expect(heading).toContainText('Oct 9, 2026');
   await page.getByRole('button',{name:'Clear '+label+' date filter',exact:true}).click();await expect(rows).toHaveCount(4);
  };
  await nav('Recording studio');await expect(page.locator('.recording-row')).toHaveCount(4);
  await verify('recordings',page.locator('.recording-row'),page.getByRole('heading',{name:/Your recordings/}));
  const card=page.locator('.card').filter({has:page.getByRole('heading',{name:/Your recordings/})});
  const actions=await card.locator('.button-row').first().boundingBox(),list=await card.locator('.recording-list').boundingBox();expect(list.y-actions.y-actions.height).toBeGreaterThanOrEqual(14);
  await card.screenshot({path:path.join(root,'recordings.png')});
  await nav('Transcript');await verify('transcripts',page.locator('.transcript-job-list [role=option]'),page.getByRole('heading',{name:/^Transcripts/}));
  await page.getByLabel('Search transcript jobs').fill('review');await page.locator('.transcript-job-list [role=option]').click();await expect(page.getByLabel('Search transcript jobs')).toHaveValue('review');await expect(page.locator('.transcript-job-list [role=option]')).toHaveCount(1);
  const typography=await page.locator('.transcript-job-list b').first().evaluate(node=>({size:getComputedStyle(node).fontSize,weight:getComputedStyle(node).fontWeight}));expect(typography).toEqual({size:'13px',weight:'500'});
  await page.getByLabel('Search transcript jobs').fill('');await page.locator('.transcript-job-panel').screenshot({path:path.join(root,'transcripts.png')});
  await nav('Notes');await expect(page.locator('.note-list button')).toHaveCount(4);await verify('notes',page.locator('.note-list button'),page.getByRole('heading',{name:/^Notebook/}));
  expect(await page.locator('.note-list b').first().evaluate(node=>({size:getComputedStyle(node).fontSize,weight:getComputedStyle(node).fontWeight}))).toEqual({size:'13px',weight:'500'});
  await page.locator('.notes-layout>section').screenshot({path:path.join(root,'notes.png')});
  await nav('Transcribe');await page.getByRole('tab',{name:/Queue & history/}).click();await verify('transcription history',page.locator('.compact-job'),page.getByRole('heading',{name:/^Queue & history/}));
  expect(await page.locator('.job-expand b').first().evaluate(node=>({size:getComputedStyle(node).fontSize,weight:getComputedStyle(node).fontWeight}))).toEqual({size:'13px',weight:'500'});
  await page.locator('.card').filter({has:page.getByRole('heading',{name:/^Queue & history/})}).screenshot({path:path.join(root,'queue.png')});
  console.log('PASS: exact-date filters and clearing in all four sections, header placement, compact picker size, recording spacing, readable transcript typography and search preservation. Screenshots: '+root);
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
