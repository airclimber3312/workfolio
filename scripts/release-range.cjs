// Rebuild each historical renderer/main from its own commit; publish verified binaries only.
const fs=require('node:fs'),path=require('node:path'),{execFileSync,spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),release=path.join(root,'release/workfolio'),staging=path.join(root,'build/release-range');
const versions=[['1.3.1','c0e7eca'],['1.3.2','16b0559'],['1.3.3','25d4c10'],['1.3.4','2f5af7a'],['1.3.5','29e893b'],['1.3.6','6da1e9b'],['1.3.7','e1bb903'],['1.3.8','e924c24']];
const stateFile=path.join(release,'range-status.json'),state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):{};
const ready=[],errors=[];let building=true;
function status(version,stage){state[version]={...state[version],stage,time:new Date().toISOString()};fs.writeFileSync(stateFile,JSON.stringify(state,null,2)+'\n');console.log(version+': '+stage);}
function command(file,args,cwd=root){return new Promise((resolve,reject)=>{const child=spawn(file,args,{cwd,windowsHide:true,stdio:'inherit'});child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(path.basename(file)+' exited '+code)));});}
function helper(name,version,packageRoot,cwd,args=[]){
 const script=`const p=require(${JSON.stringify(path.join(root,'scripts/release-paths.cjs'))}),path=require('node:path');Object.assign(p,{version:${JSON.stringify(version)},root:${JSON.stringify(cwd)},packageRoot:${JSON.stringify(packageRoot)},installerRoot:path.join(${JSON.stringify(packageRoot)},'nsis-web'),extractedRoot:path.join(${JSON.stringify(packageRoot)},'win-unpacked'),assetsRoot:${JSON.stringify(path.join(release,'v'+version))}});process.argv=['node','helper',...${JSON.stringify(args)}];require(${JSON.stringify(path.join(root,'scripts',name))});`;
 return command(process.execPath,['-e',script],cwd);
}
function safeRemove(folder){
 const absolute=path.resolve(folder);if(!absolute.startsWith(root+path.sep)||absolute===root)throw Error('Cleanup outside workspace');
 if(!fs.existsSync(absolute))return;
 // Unlink junctions themselves, never recursively visit shared runtimes.
 const visit=file=>{const stat=fs.lstatSync(file);if(stat.isSymbolicLink()){fs.unlinkSync(file);return;}if(stat.isDirectory())for(const entry of fs.readdirSync(file))visit(path.join(file,entry));};
 visit(absolute);fs.rmSync(absolute,{recursive:true,force:true});
}
async function smoke(version,packageRoot){
 const profile=path.join(staging,'smoke-'+version);fs.mkdirSync(profile,{recursive:true});
 const script=`const { _electron:e,expect }=require(${JSON.stringify(require.resolve('@playwright/test'))});(async()=>{const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const app=await e.launch({executablePath:${JSON.stringify(path.join(packageRoot,'win-unpacked/Workfolio.exe'))},args:[${JSON.stringify('--user-data-dir='+profile)}],env});try{const page=await app.firstWindow();await expect(page.getByRole('navigation')).toBeVisible();if(await app.evaluate(({app})=>app.getVersion())!==${JSON.stringify(version)})throw Error('Wrong executable version');const data=await page.evaluate(()=>window.desktop.bootstrap());if(!Array.isArray(data.jobs)||!data.settings)throw Error('Invalid bootstrap');console.log('PASS packaged startup and SQLite bootstrap '+${JSON.stringify(version)});}finally{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy()));await app.close();}})().catch(error=>{console.error(error);process.exitCode=1;});`;
 await command(process.execPath,['-e',script]);safeRemove(profile);
}
async function prepare(version,commit,packageRoot,cwd){
 await helper('verify-local-release.cjs',version,packageRoot,cwd);await smoke(version,packageRoot);
 await helper('prepare-release-assets.cjs',version,packageRoot,cwd);await helper('publish-release.cjs',version,packageRoot,cwd,['--verify-only']);
 const notes=path.join(staging,'release-'+version+'.md');
 const instructions=`# Workfolio ${version}\n\nDownload **all** assets into one folder, then run:\n\n\`\`\`powershell\n.\\Prepare-Workfolio-${version}.ps1\n\`\`\`\n\nThis verifies and joins the application payload; then run Setup.exe. For an extracted app, run the same script with \`-Extract\`, then open \`Workfolio-${version}-Portable/Workfolio.exe\`. Keep the entire extracted folder together. Source-code ZIP/TAR downloads are not the runnable app.\n\nBuilt from commit \`${commit}\`. ${version==='1.3.8'?'Recommended latest version.':'Historical version; v1.3.8 includes later fixes.'}\n\n`;
 fs.writeFileSync(notes,instructions+fs.readFileSync(path.join(cwd,'docs/releases',version+'.md'),'utf8'));
 ready.push({version,commit,packageRoot,cwd,notes});status(version,'ready to upload');
}
async function buildAll(){
 try{
  for(const [version,short] of versions){
   const commit=execFileSync('git',['rev-parse',short],{cwd:root,encoding:'utf8'}).trim();state[version]={...state[version],commit};
   if(state[version].stage==='published'){console.log(version+': already published');continue;}
   if(version==='1.3.8')continue;
   // The Python backend and dependency lock have not changed across this series.
   execFileSync('git',['diff','--exit-code',commit,'e924c24','--','backend','requirements.txt','scripts/pyinstaller-hooks'],{cwd:root,stdio:'pipe'});
   const cwd=path.join(staging,version),packageRoot=path.join(release,'workfolio-'+version);
   if(!fs.existsSync(path.join(packageRoot,'nsis-web','release-verification.json'))){
    if(!fs.existsSync(path.join(cwd,'package.json'))){fs.mkdirSync(cwd,{recursive:true});const tar=path.join(staging,version+'.tar');fs.writeFileSync(tar,execFileSync('git',['archive','--format=tar',commit],{cwd:root,maxBuffer:100*1024*1024}));execFileSync('tar',['-xf',tar,'-C',cwd],{windowsHide:true});fs.unlinkSync(tar);}
    const actual=JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).version;if(actual!==version)throw Error('Historical commit/version mismatch');
    for(const name of ['backend','ffmpeg']){const target=path.join(cwd,'resources',name);if(fs.existsSync(target))safeRemove(target);fs.symlinkSync(path.join(root,'resources',name),target,'junction');}
    fs.cpSync(path.join(root,'resources/licenses'),path.join(cwd,'resources/licenses'),{recursive:true});
    status(version,'installing locked dependencies');await command('powershell.exe',['-NoProfile','-NonInteractive','-Command','& npm.cmd ci --ignore-scripts; exit $LASTEXITCODE'],cwd);
    status(version,'building');await command('powershell.exe',['-NoProfile','-NonInteractive','-Command','& npm.cmd run build; exit $LASTEXITCODE'],cwd);
    await command('powershell.exe',['-NoProfile','-NonInteractive','-Command','& npm.cmd test; exit $LASTEXITCODE'],cwd);
    await command(process.execPath,[path.join(cwd,'scripts/check-resources.cjs')],cwd);
    status(version,'packaging');await command(process.execPath,[require.resolve('electron-builder/cli.js'),'--win','nsis-web','--config.directories.output='+packageRoot],cwd);
   }
   await prepare(version,commit,packageRoot,cwd);
   // Bound disk usage: do not start another historical build until this release uploads.
   while(state[version].stage!=='published'&&!errors.length)await new Promise(resolve=>setTimeout(resolve,1000));
   if(errors.length)throw errors[0];
  }
 }catch(error){errors.push(error);console.error(error);}finally{building=false;}
}
async function publishAll(){
 try{
  while(building||ready.length){
   const item=ready.shift();if(!item){await new Promise(resolve=>setTimeout(resolve,1000));continue;}
   status(item.version,'uploading verified assets');
   await helper('publish-release.cjs',item.version,item.packageRoot,item.cwd,['--target',item.commit,'--notes-file',item.notes,...item.version==='1.3.8'?[]:['--not-latest']]);
   const ref=JSON.parse(execFileSync('gh',['api','repos/airclimber3312/workfolio/git/ref/tags/v'+item.version],{cwd:root,encoding:'utf8'}));if(ref.object.sha!==item.commit)throw Error('Published tag has wrong source commit');
   status(item.version,'published');
   if(item.version!=='1.3.8'){safeRemove(item.packageRoot);safeRemove(path.join(release,'v'+item.version));safeRemove(item.cwd);}
  }
 }catch(error){errors.push(error);building=false;console.error(error);}
}
(async()=>{
 fs.mkdirSync(staging,{recursive:true});
 const [version,short]=versions.at(-1),commit=execFileSync('git',['rev-parse',short],{cwd:root,encoding:'utf8'}).trim();
 if(state[version]?.stage!=='published')await prepare(version,commit,path.join(release,'workfolio-1.3.8-captions'),root);
 await Promise.all([buildAll(),publishAll()]);
 if(errors.length)throw errors[0];console.log('All releases v1.3.1 through v1.3.8 published and verified.');
})().catch(error=>{console.error(error);process.exitCode=1;});
