// Prepare GitHub-sized release assets without changing the installer's original sidecar bytes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {version,installerRoot,assetsRoot}=require('./release-paths.cjs');
(async()=>{
 const source=installerRoot,target=assetsRoot;fs.mkdirSync(target,{recursive:true});
 const payload=`workfolio-${version}-x64.nsis.7z`,installer=`Workfolio-${version}-Setup.exe`,pieceSize=1000000000;
 fs.copyFileSync(path.join(source,installer),path.join(target,installer));
 const whole=crypto.createHash('sha256'),parts=[];let index=0,written=0,handle,partHash;
 for await(const block of fs.createReadStream(path.join(source,payload),{highWaterMark:8*1024*1024})){
  whole.update(block);let offset=0;
  while(offset<block.length){
   if(!handle){const name=payload+'.'+String(++index).padStart(3,'0');handle=fs.openSync(path.join(target,name),'w');parts.push({name,sha256:'',size:0});partHash=crypto.createHash('sha256');written=0;}
   const length=Math.min(pieceSize-written,block.length-offset),bytes=block.subarray(offset,offset+length);fs.writeSync(handle,bytes);partHash.update(bytes);written+=length;offset+=length;
   if(written===pieceSize){fs.closeSync(handle);handle=undefined;Object.assign(parts[parts.length-1],{sha256:partHash.digest('hex'),size:written});}
  }
 }
 if(handle){fs.closeSync(handle);Object.assign(parts[parts.length-1],{sha256:partHash.digest('hex'),size:written});}
 const extractor=await require('app-builder-lib/out/toolsets/7zip').getPath7za();
 fs.copyFileSync(extractor,path.join(target,'7za.exe'));
 const archiveTools=path.dirname(path.dirname(extractor));
 for(const [original,name] of [['LICENSE.txt','7-Zip-LICENSE.txt'],['COPYING','7-Zip-COPYING.txt']])fs.copyFileSync(path.join(archiveTools,original),path.join(target,name));
 const extractorSha256=crypto.createHash('sha256').update(fs.readFileSync(extractor)).digest('hex');
 const installerSha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(target,installer))).digest('hex');
 const manifest={version,payload,sha256:whole.digest('hex'),installerSha256,extractorSha256,parts};fs.writeFileSync(path.join(target,'payload-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 fs.copyFileSync(path.resolve('scripts/prepare-release.ps1'),path.join(target,`Prepare-Workfolio-${version}.ps1`));
 const checksums=[];for(const name of fs.readdirSync(target).filter(n=>n!=='SHA256SUMS.txt'&&fs.statSync(path.join(target,n)).isFile())){const hash=crypto.createHash('sha256');for await(const bytes of fs.createReadStream(path.join(target,name)))hash.update(bytes);checksums.push(hash.digest('hex')+'  '+name);}fs.writeFileSync(path.join(target,'SHA256SUMS.txt'),checksums.join('\n')+'\n');
 fs.writeFileSync(path.join(source,'SHA256SUMS.txt'),installerSha256+'  '+installer+'\n'+manifest.sha256+'  '+payload+'\n');
 console.log('Release assets: '+target+'; '+parts.length+' payload parts; full payload SHA256 '+manifest.sha256);
})().catch(error=>{console.error(error);process.exitCode=1;});
