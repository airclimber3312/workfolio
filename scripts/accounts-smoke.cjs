const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const root=path.resolve('test-results','accounts-'+Date.now());fs.mkdirSync(root,{recursive:true});const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;
 let app=await electron.launch({...(process.env.TRANSCRIBER_TEST_EXECUTABLE?{executablePath:path.resolve(process.env.TRANSCRIBER_TEST_EXECUTABLE),args:['--user-data-dir='+root]}:{args:['.']}),env,timeout:60000});
 const secret='testGoogleSecretMustRemainEncrypted';
 try{
  let page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Accounts',exact:true}).click();
  await page.getByLabel(/^Google desktop client ID/).fill('test.apps.googleusercontent.com');await page.getByLabel(/^Microsoft application/).fill('00000000-0000-4000-8000-000000000002');
  await page.getByLabel(/^Google client secret/).fill(secret);
  await page.getByRole('button',{name:'Save provider configuration',exact:true}).click();await expect(page.getByRole('status')).toContainText('Provider configuration saved.');
  await expect(page.getByLabel(/^Google client secret/)).toHaveValue('');
  const current=await page.evaluate(()=>window.desktop.accounts.configuration());expect(current).toEqual({googleClientId:'test.apps.googleusercontent.com',microsoftClientId:'00000000-0000-4000-8000-000000000002',googleSecretConfigured:true});
  expect(await page.evaluate(()=>window.desktop.accounts.profiles())).toEqual(expect.arrayContaining([expect.objectContaining({name:'General'})]));
  const invalid=await page.evaluate(async()=>{try{await window.desktop.accounts.saveConfiguration({googleClientId:'a',microsoftClientId:'b',access_token:'unsafe'});return false;}catch{return true;}});expect(invalid).toBe(true);
  const dbBytes=Buffer.concat(['workfolio.sqlite','workfolio.sqlite-wal'].filter(f=>fs.existsSync(path.join(root,f))).map(f=>fs.readFileSync(path.join(root,f))));expect(dbBytes.includes(Buffer.from(secret))).toBe(false);
  const encryptedFiles=fs.readdirSync(path.join(root,'credentials'));expect(encryptedFiles.length).toBe(1);expect(fs.readFileSync(path.join(root,'credentials',encryptedFiles[0])).includes(Buffer.from(secret))).toBe(false);
  await page.screenshot({path:path.resolve('test-results','accounts.png'),fullPage:true});
  await app.close();app=await electron.launch({...(process.env.TRANSCRIBER_TEST_EXECUTABLE?{executablePath:path.resolve(process.env.TRANSCRIBER_TEST_EXECUTABLE),args:['--user-data-dir='+root]}:{args:['.']}),env,timeout:60000});page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Accounts',exact:true}).click();
  await expect(page.getByLabel(/^Google desktop client ID/)).toHaveValue('test.apps.googleusercontent.com');await expect(page.getByLabel(/^Microsoft application/)).toHaveValue('00000000-0000-4000-8000-000000000002');
  await expect(page.getByLabel(/^Google client secret/)).toHaveAttribute('placeholder','Saved securely');
  await page.getByLabel('Remove stored Google secret').check();await page.getByRole('button',{name:'Save provider configuration',exact:true}).click();await expect(page.getByRole('status')).toContainText('Provider configuration saved.');expect((await page.evaluate(()=>window.desktop.accounts.configuration())).googleSecretConfigured).toBe(false);expect(fs.readdirSync(path.join(root,'credentials'))).toHaveLength(0);
  console.log('Accounts integration passed: editable client IDs, restart persistence, encrypted secret, removal, strict IPC validation, General profile.');
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
