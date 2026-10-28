// Remove generated workspace outputs only after verifying a complete current release.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {root,version,packageRoot,extractedRoot,installerRoot}=require('./release-paths.cjs');
const dryRun=process.argv.includes('--dry-run');
const releasesOnly=process.argv.includes('--releases-only');
function olderVersion(candidate,current){const a=candidate.split('.').map(Number),b=current.split('.').map(Number);for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]<b[i];}return false;}
function target(relative){
 const resolved=path.resolve(root,relative);
 if(!resolved.startsWith(root+path.sep)||resolved===root)throw new Error('Cleanup target outside workspace.');
 if(fs.existsSync(resolved)&&(fs.lstatSync(resolved).isSymbolicLink()||!fs.realpathSync(resolved).startsWith(root+path.sep)))throw new Error('Cleanup refuses links/outside targets: '+resolved);
 return resolved;
}
async function sha256(file){const hash=crypto.createHash('sha256');for await(const bytes of fs.createReadStream(file))hash.update(bytes);return hash.digest('hex');}
(async()=>{
 const release=path.join(root,'release/workfolio'),current='v'+version,payload='workfolio-'+version+'-x64.nsis.7z';
 const currentFolder=path.join(release,current),downloadManifest=path.join(currentFolder,'payload-manifest.json'),downloadable=fs.existsSync(downloadManifest),installer=path.join(downloadable?currentFolder:installerRoot,'Workfolio-'+version+'-Setup.exe');
 const extracted=extractedRoot;
 let manifest,extractedVersion;
 try{
  manifest=JSON.parse(fs.readFileSync(downloadable?downloadManifest:path.join(installerRoot,'release-verification.json'),'utf8'));
  extractedVersion=JSON.parse(require('@electron/asar').extractFile(path.join(extracted,'resources/app.asar'),'package.json')).version;
 }catch{console.log('Nothing removed: build and prepare a complete current release first.');return;}
 const archive=path.join(installerRoot,payload),expectedSize=manifest.size??manifest.parts.reduce((sum,part)=>sum+part.size,0);
 if(extractedVersion!==version||manifest.version!==version||manifest.payload!==payload||expectedSize<1000000||!fs.existsSync(archive)||fs.statSync(archive).size!==expectedSize||!fs.existsSync(installer)||!fs.existsSync(path.join(extracted,'Workfolio.exe'))||!fs.existsSync(path.join(extracted,'resources/backend/transcriber-backend.exe')))throw new Error('Current installer, payload and extracted app must be complete before cleanup.');
 if(await sha256(archive)!==manifest.sha256||await sha256(installer)!==manifest.installerSha256)throw new Error('Current release checksum failed; nothing removed.');
 console.log('Verified Workfolio '+version+' installer, payload SHA256 and extracted app.');
 const disposable=releasesOnly?[]:['test-results','build/backend-dist','build/backend-work','release/workfolio/win-unpacked','release/workfolio/nsis-web'];
 for(const item of fs.readdirSync(release)){const match=/^(?:v|workfolio-)(\d+\.\d+\.\d+)(?:-[a-z0-9-]+)?$/.exec(item);if(match&&olderVersion(match[1],version)&&path.join(release,item)!==packageRoot)disposable.push('release/workfolio/'+item);}
 // Legacy builds predate version-specific output directories. Identify their
 // packaged version before treating an unversioned directory as disposable.
 for(const relative of ['release/win-unpacked','release/win-unpacked.tmp']){
  try{const found=JSON.parse(require('@electron/asar').extractFile(path.join(root,relative,'resources/app.asar'),'package.json')).version;if(/^\d+\.\d+\.\d+$/.test(found)&&olderVersion(found,version))disposable.push(relative);}catch{/* Unknown folders are preserved. */}
 }
 const legacyInstallers=path.join(root,'release/nsis-web');
 if(fs.existsSync(legacyInstallers))for(const item of fs.readdirSync(legacyInstallers)){const match=/^(?:Workfolio|workfolio|Meeting-Transcriber|meeting-transcriber)-(\d+\.\d+\.\d+)-/.exec(item);if(match&&olderVersion(match[1],version))disposable.push('release/nsis-web/'+item);}
 const installers=path.join(release,'nsis-web');
 if(fs.existsSync(installers))for(const item of fs.readdirSync(installers)){const match=/(?:workfolio-|Workfolio-)(\d+\.\d+\.\d+)-/.exec(item);if(match&&olderVersion(match[1],version))disposable.push('release/workfolio/nsis-web/'+item);}
 // Preflight every resolved target before deleting any of them.
 const selected=disposable.map(relative=>({relative,file:target(relative)})).filter(item=>fs.existsSync(item.file));
 let running=[];
 if(process.platform==='win32'){
  const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Get-CimInstance Win32_Process | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress"],{encoding:'utf8',windowsHide:true}).trim();
  if(output){const parsed=JSON.parse(output);running=Array.isArray(parsed)?parsed:[parsed];}
 }
 function inspect(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isSymbolicLink())throw new Error('Cleanup refuses linked content: '+file);if(entry.isDirectory())inspect(file);}}
 for(const item of selected)if(fs.lstatSync(item.file).isDirectory())inspect(item.file);
 for(const item of selected){
  const normalized=item.file.toLowerCase();
  if(running.some(process=>(process.ExecutablePath||'').toLowerCase().startsWith(normalized+path.sep)||(process.CommandLine||'').replace(/\//g,path.sep).toLowerCase().includes(normalized))){console.log('Kept running application: '+item.relative);continue;}
  if(!dryRun)fs.rmSync(item.file,{recursive:true,force:true});console.log((dryRun?'Would remove ':'Removed ')+item.relative);}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
