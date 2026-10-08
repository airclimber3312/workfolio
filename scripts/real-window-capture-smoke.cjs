const {_electron:electron,chromium,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const {defaults}=require('../dist-electron/shared/schema.js');
(async()=>{
 const systemMode=process.env.TRANSCRIBER_TEST_AUDIO_MODE==='system';
 const root=path.resolve('test-results','capture-'+Date.now());fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify({...defaults,recordingDirectory:root,recordScreen:true,recordMicrophone:false,recordSystemAudio:false,recordSourceAudio:true,autoNotes:false}));
 const env={...process.env,TRANSCRIBER_PROFILE:root,TRANSCRIBER_CAPTURE_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;const app=await electron.launch({...executable?{executablePath:path.resolve(executable),args:['--user-data-dir='+root,'--autoplay-policy=no-user-gesture-required']}:{args:['.','--autoplay-policy=no-user-gesture-required']},env});let browser;
 try{
 const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();
 browser=await chromium.launch({channel:'chrome',headless:false,ignoreDefaultArgs:['--mute-audio'],args:['--enable-features=ApplicationAudioCaptureWin,ScreenShareDefaultAudioOn','--auto-select-window-capture-source-by-title=Workfolio window capture fixture','--autoplay-policy=no-user-gesture-required']});
 await app.evaluate(async({BrowserWindow})=>{global.captureFixture=new BrowserWindow({width:640,height:400,title:'Workfolio window capture fixture',webPreferences:{nodeIntegration:false,contextIsolation:true}});await global.captureFixture.loadURL('data:text/html,<title>Workfolio window capture fixture</title><h1>Window audio fixture</h1>');await global.captureFixture.webContents.executeJavaScript("const context=new AudioContext();window.fixtureAudio=context;const tone=context.createOscillator(),gain=context.createGain();tone.frequency.value=440;gain.gain.value=.05;tone.connect(gain).connect(context.destination);tone.start();context.resume();",true);});
 const other=await browser.newPage();await other.setContent('<title>Other audio</title>Unselected tab');await other.evaluate(()=>{const context=new AudioContext();window.fixtureAudio=context;void context.resume();const tone=context.createOscillator(),gain=context.createGain();gain.gain.value=.01;tone.frequency.value=880;tone.connect(gain).connect(context.destination);tone.start();});
 const url=await page.evaluate(()=>window.desktop.openBrowserCapture('window',true));
 const helper=await browser.newPage();await helper.goto(url);await helper.getByRole('button',{name:'Choose window'}).click();
 await expect(helper.locator('#status')).toContainText('Shared source ready',{timeout:30000});
 await page.getByRole('navigation').getByRole('button',{name:'Recording studio',exact:true}).click();await page.getByRole('button',{name:'New recording',exact:true}).first().click();
 await page.getByRole('button',{name:'Window',exact:true}).click();await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(page.locator('.capture-source-grid button')).toHaveCount(1);await page.locator('.capture-source-grid button').click();
 const shared=await page.evaluate(()=>window.desktop.captureSources());console.log('Window source audio:',shared.find(s=>s.kind==='window')?.audioScope);await expect(page.getByLabel('System audio',{exact:true})).not.toBeChecked();await expect(page.getByLabel('Window audio',{exact:true})).toBeChecked();if(systemMode){await page.getByLabel('System audio',{exact:true}).check();await expect(page.getByLabel('Window audio',{exact:true})).not.toBeChecked();}
 await page.getByLabel('Live transcription',{exact:true}).uncheck();await page.getByRole('button',{name:'Start recording',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'New recording'})).toHaveCount(0,{timeout:45000});
 await expect.poll(()=>{const list=JSON.parse(fs.readFileSync(path.join(root,'recordings.json'),'utf8'));return fs.statSync(list[0].path).size;},{timeout:20000}).toBeGreaterThan(1000);
 await page.waitForTimeout(4000);

 await page.getByLabel('Recording name').fill('Renamed window recording');await page.getByRole('button',{name:'Rename',exact:true}).click();
 await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.locator('.studio-strip')).toContainText('0 active sessions');
 const recording=JSON.parse(fs.readFileSync(path.join(root,'recordings.json'),'utf8'))[0];expect(recording.name).toBe('Renamed window recording');expect(recording.status).toBe('completed');
 const {execFileSync}=require('node:child_process');const wav=path.join(root,'audio.wav');execFileSync(path.resolve('resources/ffmpeg/ffmpeg.exe'),['-v','error','-i',recording.path,'-vn','-ar','16000','-ac','1',wav]);
 const check=execFileSync(path.resolve('.venv/Scripts/python.exe'),['-c',`import wave,numpy as np
w=wave.open(r'${wav}');data=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(float);spec=np.abs(np.fft.rfft(data));freq=np.fft.rfftfreq(len(data),1/16000);a=spec[(freq>435)&(freq<445)].max();b=spec[(freq>875)&(freq<885)].max();print(a/b);assert (b>a*.05 if ${systemMode?'True':'False'} else a>20*b), 'Selected audio mode did not match saved audio'`],{encoding:'utf8'});console.log('Selected window vs unrelated Chrome audio ratio: '+check.trim());
 await page.screenshot({path:path.join(root,'capture.png'),fullPage:true});console.log('Real Windows '+(systemMode?'whole-system':'window-only')+' audio/video capture, WebRTC handoff, rename and stop passed: '+root);
 }finally{await browser?.close();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>window.destroy()));await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
