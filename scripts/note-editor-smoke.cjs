// Isolated Electron profile; no model download or inference fixtures required.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {readProfile}=require('./test-profile.cjs');
(async()=>{
 const root=path.resolve('test-results','note-editor-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const id='73000000-0000-4000-8000-000000000001';
 fs.writeFileSync(path.join(root,'notes.json'),JSON.stringify([{id,title:'Legacy formatted note',body:'Legacy content',html:'<h2>Legacy heading</h2><p><strong>Legacy content</strong></p>',updatedAt:Date.now()}]));
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 const exe=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const app=await electron.launch({...exe?{executablePath:exe,args:['--user-data-dir='+root]}:{args:['.']},env});
 try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const select=async()=>{await page.getByRole('navigation').getByRole('button',{name:'Notes',exact:true}).click();await page.locator('.note-list button').first().click();};
  await select();const edit=page.getByLabel('Edit note'),body=page.getByRole('textbox',{name:'Note body',exact:true}),raw=page.getByLabel('Note Markdown'),title=page.getByLabel('Note title');
  await expect(edit).not.toBeChecked();await expect(body).toHaveAttribute('contenteditable','false');await expect(title).toHaveAttribute('readonly','');await expect(body.locator('strong')).toHaveText('Legacy content');
  await title.click();await expect(title).toBeFocused();await expect(title).toHaveCSS('outline-style','none');await expect(title).toHaveCSS('box-shadow','none');
  await page.getByRole('button',{name:'Markdown',exact:true}).click();await expect(raw).toHaveAttribute('readonly','');expect(await raw.inputValue()).toContain('**Legacy content**');
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();await edit.check();await expect(raw).not.toHaveAttribute('readonly');await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  await title.click();await expect(title).toBeFocused();await expect(title).toHaveCSS('outline-style','solid');
  const markdown='# Meeting\n\n**Decision** and *context* with [link](https://example.com).\n\n- [x] Done\n- [ ] Next\n\n| Owner | Task |\n| --- | --- |\n| Team | Ship |\n\n```js\nconst ready = true;\n```\n\n'+Array.from({length:80},(_,i)=>'Paragraph '+i).join('\n\n')+'\n';
  await raw.fill(markdown);await page.getByRole('button',{name:'Formatted',exact:true}).click();await expect(body.locator('h1')).toHaveText('Meeting');await expect(body.locator('strong')).toHaveText('Decision');await expect(body.locator('table')).toHaveCount(1);await expect(body.locator('input[type=checkbox]')).toHaveCount(2);await expect(body.locator('pre')).toContainText('const ready = true;');
  await page.screenshot({path:path.join(root,'formatted-note.png'),fullPage:true});
  const dimensions=await page.locator('.note-content-scroll').evaluate(e=>({height:e.clientHeight,scroll:e.scrollHeight,overflow:getComputedStyle(e).overflowY}));expect(dimensions.height).toBeLessThanOrEqual(520);expect(dimensions.scroll).toBeGreaterThan(dimensions.height);expect(dimensions.overflow).toBe('auto');
  await page.getByRole('button',{name:'Markdown',exact:true}).click();await expect(raw).toHaveValue(markdown);await edit.uncheck();await expect(raw).toHaveAttribute('readonly','');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();expect(readProfile(root,'notes')[0].markdown).toBe(markdown);
  await page.reload();await select();await page.getByRole('button',{name:'Markdown',exact:true}).click();await expect(raw).toHaveValue(markdown);await expect(edit).not.toBeChecked();await page.getByRole('button',{name:'Formatted',exact:true}).click();await edit.check();await body.fill('Rich edit preserved');await body.press('Control+a');await page.getByRole('button',{name:'Bold',exact:true}).click();await page.getByRole('button',{name:'Markdown',exact:true}).click();expect((await raw.inputValue()).trim()).toBe('# **Rich edit preserved**');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();expect(readProfile(root,'notes')[0].markdown.trim()).toBe('# **Rich edit preserved**');expect(readProfile(root,'notes')[0].html).toContain('<strong>Rich edit preserved</strong>');
  await page.getByRole('button',{name:'Formatted',exact:true}).click();
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.resolve('resources/icon.png'));
  await page.getByRole('button',{name:'Add image or audio',exact:true}).click();await expect(body.locator('img')).toHaveCount(1);await page.getByRole('button',{name:'Markdown',exact:true}).click();expect(await raw.inputValue()).toContain('noteasset://');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  await page.reload();await select();await expect(body.locator('img')).toHaveCount(1);await expect.poll(()=>body.locator('img').evaluate(e=>e.naturalWidth)).toBe(256);await expect(page.getByRole('button',{name:'Remove icon.png',exact:true})).toBeDisabled();
  await edit.check();await page.getByRole('button',{name:'Markdown',exact:true}).click();await page.getByRole('button',{name:'Remove icon.png',exact:true}).click();expect(await raw.inputValue()).not.toContain('noteasset://');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();expect(readProfile(root,'notes')[0].assets).toEqual([]);
  expect(errors).toEqual([]);console.log('PASS: read-only default, explicit Edit, bounded internal scroll, legacy rich content, Markdown exact persistence/reload, formatted/Markdown switches, tasks/tables/code, rich edits returning to Markdown, and attachment round-trip/removal.');
 }finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
