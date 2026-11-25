const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','history-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const jobs=Array.from({length:125},(_,i)=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,media:{path:path.resolve('test-results','history-fixtures',`Meeting ${i}.webm`),name:`Meeting ${i}.webm`,size:0,duration:30,mediaType:'video',audioCodec:'opus'},settings:defaults,state:i%2?'Failed':'Completed',progress:1,stage:'Done',message:i%2?'Test failure':'Done',createdAt:Date.now()+i,outputs:[]}));
 fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify(jobs));fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,outputDirectory:root}));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch(process.env.TRANSCRIBER_TEST_EXECUTABLE?{executablePath:process.env.TRANSCRIBER_TEST_EXECUTABLE,args:['--user-data-dir='+root],env}:{args:['.'],env});
 try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.getByRole('navigation').getByRole('button',{name:'Transcribe',exact:true}).click();await page.getByRole('tab',{name:/Queue & history/}).click();
  await expect(page.locator('.compact-job')).toHaveCount(20);await expect(page.locator('.job-details').first()).toBeHidden();
  await page.getByRole('button',{name:'Expand job Meeting 124.webm',exact:true}).click();await expect(page.locator('#job-00000000-0000-4000-8000-000000000124')).toBeVisible();await page.getByRole('button',{name:'Collapse job Meeting 124.webm',exact:true}).click();
  await page.getByRole('button',{name:'Next history page'}).click();await expect(page.locator('.history-pagination')).toContainText('21-40 of 125');
  await page.getByLabel('Search transcription history').fill('Meeting 12');await expect(page.locator('.compact-job')).toHaveCount(7);
  await page.getByLabel('Filter transcription history',{exact:true}).selectOption('Failed');await expect(page.locator('.compact-job')).toHaveCount(2);
  await page.getByRole('tab',{name:'New transcription',exact:true}).click();await page.getByRole('tab',{name:/Queue & history/}).click();await expect(page.getByLabel('Search transcription history')).toHaveValue('Meeting 12');
  await page.getByLabel('Search transcription history').fill('missing file');await expect(page.getByRole('heading',{name:'No matching jobs'})).toBeVisible();await page.getByRole('button',{name:'Reset search & filter'}).click();
  await page.getByLabel('Jobs per page').selectOption('100');await expect(page.locator('.compact-job')).toHaveCount(100);await page.getByRole('button',{name:'Next history page'}).click();await expect(page.locator('.compact-job')).toHaveCount(25);
  await page.getByLabel('Search transcription history').fill('Meeting 124');await page.getByRole('button',{name:'Expand job Meeting 124.webm',exact:true}).click();await page.locator('#job-00000000-0000-4000-8000-000000000124').getByTitle('Remove job',{exact:true}).click();
  const deletion=page.getByRole('dialog',{name:'Delete transcript',exact:true});
  await deletion.getByLabel('Delete transcript data and history',{exact:true}).check();await deletion.getByRole('button',{name:'Confirm deletion',exact:true}).click();await expect(page.getByRole('heading',{name:'No matching jobs'})).toBeVisible();
  expect(errors).toEqual([]);await page.getByRole('button',{name:'Reset search & filter'}).click();await page.screenshot({path:path.join(root,'history.png')});console.log('PASS: compact rows, expansion, search, filters, pagination, persistent workspace and removal with 125 jobs.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
