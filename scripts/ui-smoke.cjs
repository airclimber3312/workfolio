const { _electron: electron, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { defaults } = require('../dist-electron/shared/schema.js');

(async () => {
  const root = path.resolve('test-results', 'ui-' + Date.now());
  const environment={...process.env,TRANSCRIBER_PROFILE:root};delete environment.ELECTRON_RUN_AS_NODE;
  const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;
  const launchOptions={env:environment,timeout:60000,...(executable ? {executablePath:path.resolve(executable),args:['--user-data-dir='+root]} : {args:['.']})};
  fs.mkdirSync(root, {recursive:true});
  const output = path.join(root, 'exports'); fs.mkdirSync(output);
  fs.writeFileSync(path.join(root,'settings.json'), JSON.stringify({...defaults,outputDirectory:output}));
  const fixture = path.resolve(process.env.TRANSCRIBER_TEST_MEDIA || 'test-results/sample.wav');
  if (!fs.existsSync(fixture)) throw new Error('Create test-results/sample.wav (any short WAV) before this integration test.');
  const application = await electron.launch(launchOptions);
  let initialClosed=false;
  const page = await application.firstWindow();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.getByRole('navigation').getByRole('button',{name:'Transcribe',exact:true}).click();
    await expect(page.getByRole('heading',{name:'A clearer record of every conversation.'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Select Files',exact:true})).toBeEnabled();
    await application.evaluate(({dialog}, fixture) => {dialog.showOpenDialog=async()=>({canceled:false,filePaths:[fixture]});},fixture);
    await page.getByRole('button',{name:'Select Files',exact:true}).click();
    await expect(page.locator('.file-details b')).toHaveText(path.basename(fixture),{timeout:30000});
    await page.getByRole('navigation').getByRole('button',{name:'Processing',exact:true}).click();
    await page.getByRole('navigation').getByRole('button',{name:'Transcribe',exact:true}).click();
    await expect(page.locator('.file-details b')).toHaveText(path.basename(fixture));
    await page.screenshot({path:path.resolve('test-results/transcribe.png'),fullPage:true});
    // Test the actual encrypted storage bridge with a test-only token, then remove it.
    const token='hf_testSecretThatMustNeverAppear';
    await page.evaluate(token=>window.desktop.token('save',token),token);
    const encrypted=fs.readFileSync(path.join(root,'token.enc'));
    if(encrypted.toString().includes(token)) throw new Error('Token was stored in plaintext');
    await page.evaluate(()=>window.desktop.token('remove'));
    // Seed only a TEST transcript to exercise editing and real Python export without model inference.
    const id=crypto.randomUUID(), key='c'.repeat(64);
    const media=await page.evaluate(async fixture=>(await window.desktop.addFiles([fixture]))[0],fixture);
    const transcript={file:media.path,duration:media.duration,language:'en',model:'tiny',speakers:{SPEAKER_00:'Speaker 1',SPEAKER_01:'Speaker 2'},segments:[{start:0,end:2,speaker:'SPEAKER_00',text:'Test transcript for editor verification.'},{start:2,end:6,speaker:'SPEAKER_01',text:'We will review the project timeline, update our notes, and decide the next steps. The conversation view should keep a longer paragraph readable without hiding its text.'},{start:6,end:8,text:'That works for me.'}],settings:{}};
    fs.mkdirSync(path.join(root,'cache',key),{recursive:true});
    fs.writeFileSync(path.join(root,'cache',key,'final.json'),JSON.stringify(transcript));
    // Relaunch with a persisted completed TEST job; the shipping code is unchanged.
    await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
    await page.getByLabel('Appearance').selectOption('light');
    await page.screenshot({path:path.resolve('test-results/settings-light.png'),fullPage:true});
    await page.getByLabel('Appearance').selectOption('dark');
    await page.getByLabel(/^Whisper model/).filter({visible:true}).selectOption('tiny');
    await page.getByLabel(/^Language/).filter({visible:true}).selectOption('en');
    await page.getByRole('heading',{name:'Speaker detection',exact:true}).locator('..').locator('..').getByLabel('Enable',{exact:true}).check();
    await page.getByLabel('Diarization model',{exact:true}).filter({visible:true}).selectOption('pyannote/speaker-diarization-3.1');
    await page.getByLabel(/^Batch size/).filter({visible:true}).fill('0');
    await expect(page.locator('.settings-actions')).toContainText('Not saved:');
    await page.getByLabel(/^Batch size/).filter({visible:true}).fill('4');
    // Close immediately after the last edit; it must survive without debounce delays.
    await application.close();
    initialClosed=true;
    const persistedSettings=JSON.parse(fs.readFileSync(path.join(root,'settings.json'),'utf8'));
    expect(persistedSettings).toMatchObject({theme:'dark',model:'tiny',language:'en',batchSize:4,diarize:true,diarizationModel:'pyannote/speaker-diarization-3.1'});
    const job={id,media,settings:{...defaults,outputDirectory:output,model:'tiny'},state:'Completed',progress:1,stage:'complete',message:'Test fixture',createdAt:Date.now(),outputs:[],cacheKey:key};
    fs.writeFileSync(path.join(root,'jobs.json'),JSON.stringify([job]));
    const reopened=await electron.launch(launchOptions);
    try {
      const editor=await reopened.firstWindow();
      await editor.getByRole('navigation').getByRole('button',{name:'Processing',exact:true}).click();
      await editor.getByRole('button',{name:'Review transcript'}).click();
      await expect(editor.getByLabel('Transcript segment 1')).toHaveValue(transcript.segments[0].text);
      expect(await reopened.evaluate(({app})=>app.getName())).toBe('Workfolio');
      await expect(editor.locator('.media-source')).toContainText(fixture);
      const range=await reopened.evaluate(async ({net},id)=>{const response=await net.fetch(`media://${id}/source`,{headers:{Range:'bytes=0-15'}});return {status:response.status,bytes:Array.from(new Uint8Array(await response.arrayBuffer())),contentRange:response.headers.get('Content-Range')};},id);
      expect(range.status).toBe(206);expect(range.bytes).toEqual(Array.from(fs.readFileSync(fixture).subarray(0,16)));expect(range.contentRange).toMatch(/^bytes 0-15\//);
      await editor.getByRole('button',{name:'Copy source path',exact:true}).click();
      expect(await reopened.evaluate(({clipboard})=>clipboard.readText())).toBe(fixture);
      if(media.mediaType !== 'audio') {
        const height=await editor.locator('video').evaluate(video=>video.clientHeight);
        expect(height).toBeGreaterThan(330);
        await editor.getByRole('button',{name:'Expand video',exact:true}).click();
        expect(await editor.locator('video').evaluate(video=>video.clientHeight)).toBeGreaterThan(height);
        await editor.getByRole('button',{name:'Normal video size',exact:true}).click();
      }
      await editor.getByLabel('Transcript view',{exact:true}).selectOption('conversation');
      await expect(editor.locator('.conversation-segment').first().locator('.timestamp')).toHaveText('[0:00]');
      await expect(editor.locator('.conversation-segment').first().locator('.segment-speaker')).toHaveText('Speaker 1:');
      await expect(editor.locator('.conversation-segment').last().locator('.segment-speaker')).toBeEmpty();
      await expect(editor.getByLabel('Speaker for segment 1',{exact:true})).toHaveCount(0);
      await editor.getByRole('button',{name:'Copy all',exact:true}).click();
      expect(await reopened.evaluate(({clipboard})=>clipboard.readText())).toContain(transcript.segments[0].text);
      await editor.getByLabel('Transcript segment 1').focus();
      await editor.getByLabel('Transcript segment 1').evaluate(input=>input.setSelectionRange(0,4));
      await editor.getByRole('button',{name:'Copy selection',exact:true}).click();
      expect(await reopened.evaluate(({clipboard})=>clipboard.readText())).toBe('Test');
      await editor.getByRole('spinbutton',{name:'Jump hours',exact:true}).fill('0');
      await editor.getByRole('spinbutton',{name:'Jump minutes',exact:true}).fill('0');
      await editor.getByRole('spinbutton',{name:'Jump seconds',exact:true}).press('ArrowUp');
      await expect(editor.getByRole('spinbutton',{name:'Jump seconds',exact:true})).toHaveValue('1');
      await editor.getByRole('button',{name:'Jump',exact:true}).click();
      await expect.poll(()=>editor.locator('video').evaluate(video=>video.currentTime)).toBe(1);
      if(media.mediaType !== 'audio') {
        await editor.locator('video').evaluate(video=>video.play());
        await expect.poll(()=>editor.locator('video').evaluate(video=>video.currentTime)).toBeGreaterThan(1);
        await editor.locator('video').evaluate(video=>{video.pause();video.currentTime=1;});
      }
      await editor.getByLabel('Search transcript',{exact:true}).focus();
      expect(await editor.getByLabel('Search transcript',{exact:true}).evaluate(input=>getComputedStyle(input).outlineStyle)).toBe('none');
      await editor.locator('.search-box').screenshot({path:path.resolve('test-results/search-focus-fixed.png')});
      await editor.getByRole('button',{name:'Speakers',exact:true}).click();
      await editor.getByLabel('Name for SPEAKER_00').fill('Dan');
      await editor.getByRole('button',{name:'Done',exact:true}).click();
      await editor.getByLabel('Transcript segment 1').fill('Edited in the desktop app.');
      await editor.getByLabel('Transcript view',{exact:true}).selectOption('cards');
      await expect(editor.getByLabel('Transcript segment 1')).toHaveValue('Edited in the desktop app.');
      await editor.getByLabel('Transcript view',{exact:true}).selectOption('conversation');
      await editor.getByRole('button',{name:'Save edits',exact:true}).click();
      await expect(editor.getByRole('button',{name:'Save edits',exact:true})).toBeDisabled();
      const saved=JSON.parse(fs.readFileSync(path.join(root,'cache',key,'final.json'),'utf8'));
      expect(saved.speakers.SPEAKER_00).toBe('Dan');expect(saved.segments[0].text).toBe('Edited in the desktop app.');
      expect(saved.segments[0]).toMatchObject({start:0,end:2,speaker:'SPEAKER_00'});
      expect(JSON.parse(fs.readFileSync(path.join(root,'settings.json'),'utf8')).transcriptView).toBe('conversation');
      await editor.screenshot({path:path.resolve('test-results/transcript.png'),fullPage:true});
      await editor.getByRole('button',{name:'Export more formats',exact:true}).click();
      await editor.getByRole('navigation').getByRole('button',{name:'Processing',exact:true}).click();
      await expect(editor.locator('.job-card .badge')).toHaveText('Completed',{timeout:30000});
      expect(fs.readdirSync(output).filter(file=>file.endsWith('.txt'))).toHaveLength(1);
      expect(fs.readFileSync(path.join(output,fs.readdirSync(output).find(file=>file.endsWith('.txt'))),'utf8')).toContain('Dan:');
      await expect(editor.getByRole('alert')).toHaveCount(0);
    } finally {await reopened.close();}
    expect(errors).toEqual([]);
    console.log('Workfolio UI smoke passed: branding, native clipboard, immediate settings persistence, both transcript views with text-only editing, source path, range requests and media seek, video expansion/playback when supplied, encrypted token, speaker rename and cached re-export.');
  } finally {if(!initialClosed)await application.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
