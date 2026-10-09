const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {version,installerRoot,extractedRoot}=require('./release-paths.cjs');
async function sha(file){const hash=crypto.createHash('sha256');for await(const bytes of fs.createReadStream(file))hash.update(bytes);return hash.digest('hex');}
(async()=>{
 const payload=`workfolio-${version}-x64.nsis.7z`,installer=`Workfolio-${version}-Setup.exe`,archive=path.join(installerRoot,payload),setup=path.join(installerRoot,installer);
 const extractedVersion=JSON.parse(require('@electron/asar').extractFile(path.join(extractedRoot,'resources/app.asar'),'package.json')).version;
 for(const folder of ['resources/backend','resources/ffmpeg'])if(fs.lstatSync(path.join(extractedRoot,folder)).isSymbolicLink())throw new Error('Packaged runtime must contain copied files, not local junctions.');
 if(extractedVersion!==version||!fs.existsSync(path.join(extractedRoot,'Workfolio.exe'))||!fs.existsSync(path.join(extractedRoot,'resources/backend/transcriber-backend.exe'))||fs.statSync(setup).size<200000||fs.statSync(archive).size<1000000)throw new Error('Complete matching Setup, payload and extracted app are required.');
 const extractor=await require('app-builder-lib/out/toolsets/7zip').getPath7za();const result=spawnSync(extractor,['t',archive],{encoding:'utf8',windowsHide:true});
 if(![0,1].includes(result.status)||!result.stdout.includes('Everything is Ok'))throw new Error('Installer archive integrity failed: '+result.stdout.slice(-1000)+result.stderr);
 const [sha256,installerSha256]=await Promise.all([sha(archive),sha(setup)]);const manifest={version,payload,size:fs.statSync(archive).size,sha256,installerSha256};
 fs.writeFileSync(path.join(installerRoot,'release-verification.json'),JSON.stringify(manifest,null,2)+'\n');fs.writeFileSync(path.join(installerRoot,'SHA256SUMS.txt'),installerSha256+'  '+installer+'\n'+sha256+'  '+payload+'\n');
 console.log('Verified Workfolio '+version+' extracted version, installer archive integrity and SHA256 checksums.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
