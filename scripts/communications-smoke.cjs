// Contract fixtures are confined to this test. Production adapters use the actual provider endpoints.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const root=path.resolve('test-results','communications-'+Date.now());fs.mkdirSync(root,{recursive:true});
 const env={...process.env,TRANSCRIBER_PROFILE:root,WORKFOLIO_GOOGLE_CLIENT_ID:'fixture-google-client',WORKFOLIO_MICROSOFT_CLIENT_ID:'fixture-microsoft-client'};delete env.ELECTRON_RUN_AS_NODE;
 let app=await electron.launch({args:['.'],env});const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
 await app.evaluate(({shell,app})=>{
  const crypto=process.getBuiltinModule('node:crypto'),originalFetch=globalThis.fetch;
  const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),OAuth=load('./dist-electron/electron/communications/oauth.js').OAuthManager,exchange=OAuth.prototype.exchange;OAuth.prototype.exchange=function(...args){this.fetcher=(...request)=>globalThis.fetch(...request);return exchange.apply(this,args);};
  const fixture=globalThis.communicationFixture={codes:new Map(),tokens:new Map(),refreshes:0,requests:0,connections:0,offline:false,rateEmail:'',forceIdentity:'',read:new Set(),sent:0};
  const json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers});
  shell.openExternal=async value=>{
   const url=new URL(value);if(!['accounts.google.com','login.microsoftonline.com'].includes(url.hostname))throw new Error('Unexpected external URL in test');
   if(url.searchParams.get('code_challenge_method')!=='S256')throw new Error('Missing PKCE');
   const callback=new URL(url.searchParams.get('redirect_uri'));callback.search=new URLSearchParams({state:'forged',code:'fixture-attacker'}).toString();if((await originalFetch(callback)).status!==400)throw new Error('Forged state accepted');
   const code='fixture-code-'+(++fixture.connections),email=fixture.forceIdentity||url.searchParams.get('login_hint')||'default@example.test';fixture.codes.set(code,{email,challenge:url.searchParams.get('code_challenge'),redirect:url.searchParams.get('redirect_uri'),scopes:url.searchParams.get('scope')});
   callback.search=new URLSearchParams({state:url.searchParams.get('state'),code}).toString();if((await originalFetch(callback)).status!==200)throw new Error('Callback rejected');
  };
  globalThis.fetch=async(value,init={})=>{
   const url=new URL(String(value));if(url.hostname==='127.0.0.1'||url.hostname==='localhost')return originalFetch(value,init);
   if(!['oauth2.googleapis.com','www.googleapis.com','login.microsoftonline.com','graph.microsoft.com'].includes(url.hostname))throw new Error('Unexpected fixture URL');
   fixture.requests++;
   if(fixture.offline)throw new TypeError('Fixture offline');
   if(url.hostname==='oauth2.googleapis.com'&&url.pathname==='/revoke')return json({});
   if(url.pathname.endsWith('/token')){
    const form=new URLSearchParams(String(init.body));let account;
    if(form.get('grant_type')==='authorization_code'){account=fixture.codes.get(form.get('code'));if(!account||form.get('redirect_uri')!==account.redirect||crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url')!==account.challenge)throw new Error('Code exchange mismatch');}
    else{fixture.refreshes++;account=fixture.tokens.get(form.get('refresh_token'));if(!account)return json({error:'invalid_grant'},400);}
    const access='fixture-secret-access-'+account.email+'-'+fixture.requests,refresh='fixture-secret-refresh-'+account.email;fixture.tokens.set(access,account);fixture.tokens.set(refresh,account);
    return json({access_token:access,refresh_token:refresh,token_type:'Bearer',expires_in:3600,scope:account.scopes});
   }
   const authorization=new Headers(init.headers).get('Authorization'),account=fixture.tokens.get(authorization?.slice(7));if(!account)return json({error:{code:'InvalidAuthenticationToken'}},401);
   const email=account.email,now=new Date().toISOString(),day=now.slice(0,10);
   if(fixture.rateEmail===email)return json({error:{code:'TooManyRequests'}},429,{'Retry-After':'120'});
   if(url.pathname==='/oauth2/v2/userinfo')return json({id:'subject-'+email,email,verified_email:true});
   if(url.pathname==='/v1.0/me')return json({id:'subject-'+email,mail:email,userPrincipalName:email});
   const message=i=>({id:'shared-'+i,from:{emailAddress:{address:'sender@example.test'}},toRecipients:[{emailAddress:{address:email}}],subject:'Message '+i+' for '+email,receivedDateTime:new Date(Date.now()-i*60000).toISOString(),bodyPreview:'Cached summary for '+email,isRead:fixture.read.has(email+':shared-'+i)});
   if(url.pathname.startsWith('/gmail/v1/')){
    if(url.pathname.endsWith('/profile'))return json({historyId:'100'});
    if(url.pathname.endsWith('/history'))return json({historyId:'101',history:[]});
    if(url.pathname.endsWith('/messages')){const offset=url.searchParams.has('pageToken')?30:0;return json({messages:Array.from({length:offset?25:30},(_,i)=>({id:'shared-'+(offset+i)})),...(offset?{}:{nextPageToken:'page2'})});}
    if(url.pathname.endsWith('/send')){fixture.sent++;return json({id:'sent'});}
    const id=url.pathname.split('/messages/')[1]?.split('/')[0];if(!id)throw new Error('Unexpected Gmail route');
    if(url.pathname.endsWith('/modify')){fixture.read.add(email+':'+id);return json({});}
    const i=Number(id.replace('shared-','')),m=message(i),full=url.searchParams.get('format')==='full';return json({id,labelIds:fixture.read.has(email+':'+id)?['INBOX']:['INBOX','UNREAD'],internalDate:String(Date.parse(m.receivedDateTime)),snippet:m.bodyPreview,payload:{headers:[{name:'From',value:'sender@example.test'},{name:'To',value:email},{name:'Subject',value:m.subject}],...(full?{mimeType:'text/plain',body:{data:Buffer.from('Full body for '+email+' '+id).toString('base64url')}}:{})}});
   }
   if(url.pathname.startsWith('/calendar/v3/')){
    if(url.pathname.endsWith('/calendarList'))return json({items:[{id:url.searchParams.has('pageToken')?'secondary':'primary'}],...(url.searchParams.has('pageToken')?{}:{nextPageToken:'cal2'})});
    if(init.method==='POST')return json({id:'created'});
    return json({items:[{id:'event',summary:'Calendar for '+email,start:{dateTime:day+'T12:00:00Z'},end:{dateTime:day+'T13:00:00Z'}}]});
   }
   if(url.pathname.includes('/messages/delta')){if(url.searchParams.has('$deltatoken'))return json({value:[],'@odata.deltaLink':'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=fixture'});const offset=url.searchParams.has('$skiptoken')?30:0;return json({value:Array.from({length:offset?25:30},(_,i)=>message(offset+i)),...(offset?{'@odata.deltaLink':'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=fixture'}:{'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$skiptoken=page2'})});}
   if(url.pathname.startsWith('/v1.0/me/messages/')){const id=url.pathname.split('/messages/')[1];if(init.method==='PATCH'){fixture.read.add(email+':'+id);return json({});}return json({...message(Number(id.replace('shared-',''))),body:{contentType:'text',content:'Full body for '+email+' '+id}});}
   if(url.pathname==='/v1.0/me/sendMail'){fixture.sent++;return json({});}
   if(url.pathname==='/v1.0/me/calendars')return json({value:[{id:'primary'}]});
   if(url.pathname.endsWith('/calendarView'))return json({value:[{id:'event',subject:'Calendar for '+email,start:{dateTime:day+'T12:00:00',timeZone:'UTC'},end:{dateTime:day+'T13:00:00',timeZone:'UTC'}}]});
   if(url.pathname==='/v1.0/me/events'&&init.method==='POST')return json({id:'created'});
   throw new Error('Unimplemented test fixture route '+url.pathname);
  };
 });
 await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();
 const connect=async(provider,email)=>{await page.getByRole('button',{name:'Add account',exact:true}).click();await page.getByLabel('Provider',{exact:true}).selectOption(provider);await page.getByLabel('Email address (optional)').fill(email);await page.getByRole('button',{name:'Connect account',exact:true}).click();await expect(page.getByRole('dialog',{name:'Connect account'})).toHaveCount(0,{timeout:20000});};
 await connect('gmail','one@example.test');await connect('gmail','two@example.test');await connect('outlook','three@example.test');
 await expect.poll(()=>page.evaluate(async()=>(await window.desktop.accounts()).filter(a=>a.lastSynced).length),{timeout:20000}).toBe(3);
 const accounts=await page.evaluate(()=>window.desktop.accounts()),one=accounts.find(a=>a.email==='one@example.test'),two=accounts.find(a=>a.email==='two@example.test');expect(accounts.filter(a=>a.provider==='gmail')).toHaveLength(2);
 expect(JSON.stringify(accounts)).not.toMatch(/fixture-secret|accessToken|refreshToken|clientSecret|clientId/);
 const encrypted=fs.readdirSync(path.join(root,'account-credentials'));expect(encrypted.filter(f=>f.endsWith('.enc'))).toHaveLength(3);for(const file of encrypted)expect(fs.readFileSync(path.join(root,'account-credentials',file)).toString()).not.toContain('fixture-secret');
 const work=await page.evaluate(()=>window.desktop.createProfile('Work'));await page.evaluate(({id,profile})=>window.desktop.associateAccount(id,profile,true),{id:one.id,profile:work.id});
 expect((await page.evaluate(profile=>window.desktop.mailPage({profileId:profile}),work.id)).messages.every(m=>m.accountId===one.id)).toBe(true);
 await page.getByRole('navigation').getByRole('button',{name:'Mail',exact:true}).click();await expect(page.locator('.mail-row')).toHaveCount(50);await page.getByRole('button',{name:'Load more messages',exact:true}).click();await expect(page.locator('.mail-row')).toHaveCount(100);await page.getByLabel('Mail account',{exact:true}).selectOption(one.id);await expect(page.locator('.mail-row')).toHaveCount(50);await page.getByRole('button',{name:'Load more messages',exact:true}).click();await expect(page.locator('.mail-row')).toHaveCount(55);
 await page.locator('.mail-row').first().click();await expect(page.locator('.message-body')).toContainText('Full body for one@example.test');
 await app.evaluate(({safeStorage},{root,id})=>{const fs=process.getBuiltinModule('node:fs'),path=process.getBuiltinModule('node:path'),file=path.join(root,'account-credentials',id+'.enc'),value=JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));value.expiresAt=0;fs.writeFileSync(file,safeStorage.encryptString(JSON.stringify(value)));},{root,id:one.id});
 const refreshes=await app.evaluate(()=>globalThis.communicationFixture.refreshes);await page.evaluate(id=>Promise.all([window.desktop.readMail(id,'shared-1'),window.desktop.readMail(id,'shared-2')]),one.id);expect(await app.evaluate(()=>globalThis.communicationFixture.refreshes)).toBe(refreshes+1);
 await page.getByRole('navigation').getByRole('button',{name:'Calendar',exact:true}).click();await page.getByLabel('Calendar account filter').selectOption(two.id);await expect.poll(()=>page.locator('.calendar-event').count(),{timeout:15000}).toBe(2);expect(await page.locator('.calendar-event').allTextContents()).toEqual(['Calendar for two@example.test','Calendar for two@example.test']);
 await app.evaluate(()=>{globalThis.communicationFixture.offline=true;});await page.evaluate(()=>window.desktop.syncAccounts());await expect.poll(()=>page.evaluate(async()=>(await window.desktop.accounts()).filter(a=>a.syncStatus==='offline').length)).toBe(3);
 const cached=await page.evaluate(id=>window.desktop.readMail(id,'shared-0'),one.id);expect(cached.body).toContain('Full body for one@example.test');await page.reload();expect((await page.evaluate(id=>window.desktop.mailPage({accountId:id}),one.id)).messages).toHaveLength(50);
 await app.evaluate(()=>{globalThis.communicationFixture.offline=false;});await page.getByRole('navigation').getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Reconnect one@example.test',exact:true}).click();await expect.poll(()=>page.evaluate(async()=>(await window.desktop.accounts()).find(a=>a.email==='one@example.test').syncStatus),{timeout:15000}).toBe('synced');expect((await page.evaluate(()=>window.desktop.accounts())).find(a=>a.email==='one@example.test').id).toBe(one.id);
 await app.evaluate(()=>{globalThis.communicationFixture.forceIdentity='wrong@example.test';});const sameIdentity=await page.evaluate(async id=>{try{await window.desktop.reconnectAccount(id);return false;}catch{return true;}},one.id);expect(sameIdentity).toBe(true);expect((await page.evaluate(()=>window.desktop.accounts())).find(a=>a.id===one.id).email).toBe('one@example.test');await app.evaluate(()=>{globalThis.communicationFixture.forceIdentity='';});
 await app.evaluate(()=>{globalThis.communicationFixture.rateEmail='one@example.test';});await page.evaluate(id=>window.desktop.syncAccounts(id),one.id);const throttled=(await page.evaluate(()=>window.desktop.accounts())).find(a=>a.id===one.id);expect(throttled.retryAt).toBeGreaterThan(Date.now()+110000);const count=await app.evaluate(()=>globalThis.communicationFixture.requests);await page.evaluate(id=>window.desktop.syncAccounts(id),one.id);expect(await app.evaluate(()=>globalThis.communicationFixture.requests)).toBe(count);
 await page.getByRole('button',{name:'Add account',exact:true}).click();await page.getByLabel('Provider',{exact:true}).selectOption('yahoo');await expect(page.getByRole('button',{name:'Connect account',exact:true})).toBeDisabled();await expect(page.getByLabel('Yahoo app password')).toHaveCount(0);await page.getByRole('button',{name:'Close account setup',exact:true}).click();
 await app.evaluate(()=>{globalThis.communicationFixture.rateEmail='';});page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Disconnect one@example.test',exact:true}).click();await expect.poll(()=>page.evaluate(async()=>(await window.desktop.accounts()).length)).toBe(2);expect(fs.existsSync(path.join(root,'account-credentials',one.id+'.enc'))).toBe(false);expect((await page.evaluate(()=>window.desktop.mailPage({}))).messages.every(m=>m.accountId!==one.id)).toBe(true);expect((await page.evaluate(id=>window.desktop.mailPage({accountId:id}),two.id)).messages).toHaveLength(50);
 await page.screenshot({path:path.join(root,'accounts.png'),fullPage:true});expect(errors).toEqual([]);
 const legacyGoogle='e2f06b7d-817c-4f0d-80d2-6494a8a573f2',legacyYahoo='f8e3357f-4f2c-453a-b674-782b6a48a8e4';
 await app.evaluate(({safeStorage},{root,google,yahoo})=>{const fs=process.getBuiltinModule('node:fs'),path=process.getBuiltinModule('node:path');fs.writeFileSync(path.join(root,'accounts.enc'),safeStorage.encryptString(JSON.stringify([{id:google,provider:'gmail',email:'legacy@example.test',clientId:'legacy-test-client',clientSecret:'fixture-legacy-client-secret',accessToken:'fixture-legacy-access',refreshToken:'fixture-legacy-refresh',expiresAt:Date.now()+3600000},{id:yahoo,provider:'yahoo',email:'legacy@yahoo.test',password:'fixture-discarded-password'}])));},{root,google:legacyGoogle,yahoo:legacyYahoo});
 await app.close();app=await electron.launch({args:['.'],env});const reopened=await app.firstWindow();await app.evaluate(()=>{globalThis.fetch=async()=>{throw new TypeError('Test restart offline');};});const migrated=await reopened.evaluate(()=>window.desktop.accounts());expect(migrated).toHaveLength(4);expect(migrated.find(a=>a.id===legacyYahoo).syncStatus).toBe('approval-required');expect(fs.existsSync(path.join(root,'accounts.enc'))).toBe(false);expect(fs.existsSync(path.join(root,'account-credentials',legacyGoogle+'.enc'))).toBe(true);expect(fs.existsSync(path.join(root,'account-credentials',legacyYahoo+'.enc'))).toBe(false);expect(JSON.stringify(migrated)).not.toMatch(/fixture-legacy|fixture-discarded|clientSecret|refreshToken|accessToken/);
 expect((await reopened.evaluate(id=>window.desktop.mailPage({accountId:id}),two.id)).messages).toHaveLength(50);for(const suffix of ['', '-wal']){const location=path.join(root,'communications.sqlite'+suffix);if(fs.existsSync(location)){const data=fs.readFileSync(location).toString();expect(data).not.toContain('fixture-secret');expect(data).not.toContain('fixture-discarded-password');expect(data).not.toContain('fixture-legacy-refresh');}}
 console.log('PASS: provider contract fixtures, real loopback PKCE, same-provider accounts, encrypted vault, refresh single-flight, SQLite pagination/profile filtering, unified UI, offline restart, reconnect identity rejection, throttling, Yahoo gate, isolated disconnect and legacy migration. Artifacts: '+root);
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
