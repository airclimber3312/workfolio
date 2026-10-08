const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const root=path.resolve('test-results','note-selection-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const directory=path.join(root,'note-assets');fs.mkdirSync(directory);
 const original=path.join(root,'original-image.png');fs.copyFileSync(path.resolve('resources/icon.png'),original);
 const notes=['Remove Alpha','Remove Beta','Keep Gamma'].map(title=>({id:crypto.randomUUID(),title,body:'Body for '+title,updatedAt:Date.now()}));
 const assets=notes.map(note=>{const id=crypto.randomUUID(),file=id+'.png';fs.copyFileSync(original,path.join(directory,file));return {id,noteId:note.id,file,name:'copy.png',kind:'image',mime:'image/png',url:'noteasset://'+id};});
 fs.writeFileSync(path.join(directory,'assets.json'),JSON.stringify(assets));fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify(notes));fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(defaults));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;const app=await electron.launch({...executable?{executablePath:path.resolve(executable),args:['--user-data-dir='+root]}:{args:['.']},env});try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const logo=page.locator('.brand-icon');await expect(logo).toBeVisible();const image=await logo.evaluate(img=>({src:img.src,width:img.naturalWidth}));expect(image.width).toBe(256);const iconBytes=await logo.evaluate(async img=>Array.from(new Uint8Array(await(await fetch(img.src)).arrayBuffer())));expect(Buffer.from(iconBytes).equals(fs.readFileSync('resources/icon.png'))).toBe(true);
  await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();await expect(page.locator('.note-list button')).toHaveCount(3);
  expect(await page.evaluate(async()=>{try{await window.desktop.deleteNotes(['invalid']);return false;}catch{return true;}})).toBe(true);await expect(page.locator('.note-list button')).toHaveCount(3);
  await page.getByLabel('Search notes').fill('Remove');await page.getByRole('button',{name:'Select all shown',exact:true}).click();await expect(page.locator('.note-list input:checked')).toHaveCount(2);
  await page.getByLabel('Search notes').fill('');await expect(page.getByLabel('Select note Keep Gamma')).not.toBeChecked();await page.locator('.note-list button').filter({hasText:'Keep Gamma'}).click();
  await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await page.getByRole('dialog',{name:'Delete selected notes'}).getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.locator('.note-list button')).toHaveCount(3);
  await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await page.getByRole('dialog',{name:'Delete selected notes'}).getByRole('button',{name:'Delete notes',exact:true}).click();await expect(page.locator('.note-list button')).toHaveCount(1);await expect(page.getByLabel('Note title')).toHaveValue('Keep Gamma');
  expect(JSON.parse(fs.readFileSync(path.join(root,'notes.json'))).map(n=>n.title)).toEqual(['Keep Gamma']);for(const a of assets.slice(0,2))expect(fs.existsSync(path.join(directory,a.file))).toBe(false);expect(fs.existsSync(path.join(directory,assets[2].file))).toBe(true);expect(fs.existsSync(original)).toBe(true);
  await page.getByLabel('Select note Keep Gamma').check();await page.getByRole('button',{name:'Delete selected (1)',exact:true}).click();await page.getByRole('dialog',{name:'Delete selected notes'}).getByRole('button',{name:'Delete notes',exact:true}).click();await expect(page.getByLabel('Note title')).toHaveCount(0);await expect(page.locator('.note-list button')).toHaveCount(0);expect(fs.existsSync(original)).toBe(true);expect(fs.existsSync(path.join(directory,assets[2].file))).toBe(false);expect(errors).toEqual([]);
  console.log('PASS: shared brand image, filtered note selection, cancel, validated bulk deletion, unselected note/attachment preservation and original source-file preservation.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
