// Explicit test-only HTTP fixtures; real Electron safeStorage, IPC, and localhost OAuth callbacks.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const root=path.resolve('test-results','oauth-settings-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const env={...process.env,TRANSCRIBER_PROFILE:root};delete env.ELECTRON_RUN_AS_NODE;for(const key of Object.keys(env))if(key.startsWith('WORKFOLIO_GOOGLE_')||key.startsWith('WORKFOLIO_MICROSOFT_'))delete env[key];
 const executable=process.env.TRANSCRIBER_TEST_EXECUTABLE;
 const launch=()=>electron.launch({... (executable ? {executablePath:path.resolve(executable),args:['--user-data-dir='+root]} : {args:['.']}),env,timeout:60000});let app=await launch();
 try{
  let page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByLabel('Google Desktop client ID',{exact:true}).fill('123456789-contract.apps.googleusercontent.com');
  await page.getByLabel(/^Google Desktop client secret/).fill('test-only-desktop-secret');await page.getByRole('button',{name:'Save OAuth settings',exact:true}).click();
  await expect(page.locator('.oauth-test-result')).toContainText('Saved securely');await expect(page.getByLabel(/^Google Desktop client secret/)).toHaveValue('');
  expect(fs.readFileSync(path.join(root,'oauth-applications.enc')).toString()).not.toContain('test-only-desktop-secret');
  const publicConfig=await page.evaluate(()=>window.desktop.oauthApplications());expect(publicConfig[0].secretConfigured).toBe(true);expect(JSON.stringify(publicConfig)).not.toContain('test-only-desktop-secret');
  const unsafe=await page.evaluate(async()=>{try{await window.desktop.saveOAuthApplication({provider:'outlook',clientId:'not-a-uuid'});return false;}catch{return true;}});expect(unsafe).toBe(true);
  await page.getByLabel('OAuth provider',{exact:true}).selectOption('outlook');await page.getByLabel('Microsoft application client ID',{exact:true}).fill('7daaaf0b-20b8-4d0c-bfb3-3195a4c00bfb');await page.getByLabel(/^Microsoft tenant/).fill('organizations');await page.getByRole('button',{name:'Save OAuth settings',exact:true}).click();await expect(page.locator('.oauth-test-result')).toContainText('Saved securely');
  await app.close();app=await launch();page=await app.firstWindow();await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByLabel('Google Desktop client ID',{exact:true})).toHaveValue('123456789-contract.apps.googleusercontent.com');await expect(page.getByLabel(/^Google Desktop client secret/)).toHaveValue('');
  await app.evaluate(({app,shell})=>{
   const original=globalThis.fetch;const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});globalThis.testOAuthRequests=0;
   globalThis.fetch=async(value,init={})=>{const url=new URL(String(value));if(url.hostname==='127.0.0.1'||url.hostname==='localhost')return original(value,init);globalThis.testOAuthRequests++;
    if(url.href==='https://accounts.google.com/.well-known/openid-configuration')return json({authorization_endpoint:'https://accounts.google.com/o/oauth2/v2/auth',token_endpoint:'https://oauth2.googleapis.com/token'});
    if(url.hostname==='login.microsoftonline.com'&&url.pathname.endsWith('/.well-known/openid-configuration'))return json({authorization_endpoint:'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',token_endpoint:'https://login.microsoftonline.com/organizations/oauth2/v2.0/token'});
    if(url.href==='https://oauth2.googleapis.com/token')return json({token_type:'Bearer',access_token:'test-only-access',refresh_token:'test-only-refresh',expires_in:3600});
    if(url.href==='https://www.googleapis.com/oauth2/v2/userinfo')return json({id:'test-identity',email:'test@example.test',verified_email:true});
    if(url.pathname.endsWith('/profile'))return json({historyId:'1'});if(url.pathname.endsWith('/messages'))return json({messages:[]});if(url.pathname.endsWith('/calendarList'))return json({items:[]});
    throw new Error('Unexpected test request');};
   // The production manager captures fetch at construction; inject only in this test process.
   const require=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');const {OAuthManager}=require('./dist-electron/electron/communications/oauth.js');const exchange=OAuthManager.prototype.exchange;OAuthManager.prototype.exchange=function(...args){this.fetcher=globalThis.fetch;return exchange.apply(this,args);};
   shell.openExternal=async value=>{const authorization=new URL(value),callback=new URL(authorization.searchParams.get('redirect_uri'));if(authorization.searchParams.get('code_challenge_method')!=='S256')throw new Error('Missing PKCE');callback.searchParams.set('state',authorization.searchParams.get('state'));callback.searchParams.set('code','test-only-code');const response=await original(callback);if(!response.ok)throw new Error('Callback failed');};
  });
  await page.getByRole('button',{name:'Check configuration',exact:true}).click();await expect(page.locator('.oauth-test-result')).toContainText('localhost callback');
  await page.getByRole('button',{name:'Test sign-in',exact:true}).click();await expect(page.locator('.oauth-test-result')).toContainText('Sign-in succeeded');await expect(page.locator('.account-row')).toContainText('test@example.test');
  const accounts=await page.evaluate(()=>window.desktop.accounts());expect(accounts).toHaveLength(1);expect(JSON.stringify(accounts)).not.toMatch(/test-only-access|test-only-refresh/);
  await page.getByLabel('OAuth provider',{exact:true}).selectOption('outlook');await expect(page.getByLabel(/^Microsoft tenant/)).toHaveValue('organizations');await page.getByRole('button',{name:'Check configuration',exact:true}).click();await expect(page.locator('.oauth-test-result')).toContainText('provider endpoints');
  await page.getByLabel('OAuth provider',{exact:true}).selectOption('gmail');await page.getByLabel('Remove the saved Google client secret',{exact:true}).check();await page.getByRole('button',{name:'Save OAuth settings',exact:true}).click();await expect(page.locator('.oauth-test-result')).toContainText('Saved securely');expect((await page.evaluate(()=>window.desktop.oauthApplications()))[0].secretConfigured).toBe(false);
  await page.screenshot({path:path.join(root,'settings.png'),fullPage:true});console.log('PASS: UI OAuth configuration, encrypted secret retention/removal, restart persistence, fixed-provider discovery, real callback + PKCE test-sign-in, account connection and token isolation. Artifacts: '+root);
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
