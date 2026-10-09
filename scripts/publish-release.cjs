// Validate all local assets before creating/uploading a draft; publish only after remote verification.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync,spawn}=require('node:child_process');
const {version,assetsRoot,root}=require('./release-paths.cjs');
const verifyOnly=process.argv.includes('--verify-only');
const option=name=>{const index=process.argv.indexOf(name);return index<0?undefined:process.argv[index+1];};
const target=option('--target')||'main',notesFile=option('--notes-file')||'docs/releases/'+version+'.md';
if(target!=='main'&&!/^[a-f0-9]{40}$/.test(target))throw new Error('Release target must be main or a full commit SHA.');
const latest=!process.argv.includes('--not-latest');
// HTTP/1 avoids observed stalled large uploads through the local connection.
const gh=args=>execFileSync('gh',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024,timeout:args[1]==='upload'?60*60*1000:60000,env:{...process.env,...args[1]==='upload'?{GODEBUG:[process.env.GODEBUG,'http2client=0'].filter(Boolean).join(',')}:{}}});
async function uploadAsset(tag,asset){
 for(let attempt=1;attempt<=3;attempt++){
  try{
   console.log('Uploading '+asset.name+' ('+asset.size+' bytes, attempt '+attempt+')...');
   await new Promise((resolve,reject)=>{
    const child=spawn('gh',['release','upload',tag,asset.file,'--clobber'],{cwd:root,windowsHide:true,env:{...process.env,GODEBUG:[process.env.GODEBUG,'http2client=0'].filter(Boolean).join(',')},stdio:['ignore','ignore','pipe']});
    let errorText='';child.stderr.on('data',bytes=>{errorText=(errorText+bytes.toString()).slice(-4000);});
    const timer=setTimeout(()=>{child.kill();},60*60*1000);
    child.on('error',error=>{clearTimeout(timer);reject(error);});
    child.on('close',(code,signal)=>{clearTimeout(timer);if(code===0)resolve();else reject(new Error(asset.name+': '+(errorText.trim()||signal||'upload failed')));});
   });
   return;
  }catch(error){if(attempt===3)throw error;console.log('Retrying '+asset.name+' with a fresh connection.');}
 }
}
async function sha(file){const hash=crypto.createHash('sha256');for await(const block of fs.createReadStream(file))hash.update(block);return hash.digest('hex');}
(async()=>{
 const manifestPath=path.join(assetsRoot,'payload-manifest.json');
 if(!fs.existsSync(manifestPath))throw new Error('No prepared release assets. Run node scripts/prepare-release-assets.cjs first. Nothing uploaded.');
 const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
 const payload=`workfolio-${version}-x64.nsis.7z`,installer=`Workfolio-${version}-Setup.exe`;
 if(manifest.version!==version||manifest.payload!==payload||!Array.isArray(manifest.parts)||!manifest.parts.length||manifest.parts.length>20)throw new Error('Invalid or mismatched release manifest. Nothing uploaded.');
 const expected=[installer,'7za.exe','7-Zip-LICENSE.txt','7-Zip-COPYING.txt',`Prepare-Workfolio-${version}.ps1`,'payload-manifest.json','SHA256SUMS.txt'];
 manifest.parts.forEach((part,index)=>{if(part.name!==payload+'.'+String(index+1).padStart(3,'0')||!Number.isSafeInteger(part.size)||part.size<1||part.size>=2*1024**3||!/^[a-f0-9]{64}$/.test(part.sha256))throw new Error('Invalid payload part.');expected.push(part.name);});
 const checksums=new Map();
 for(const line of fs.readFileSync(path.join(assetsRoot,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/)){const match=/^([a-f0-9]{64})  (.+)$/.exec(line);if(!match||checksums.has(match[2]))throw new Error('Invalid checksums file.');checksums.set(match[2],match[1]);}
 const local=[];
 for(const name of expected){
  const file=path.join(assetsRoot,name);if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()||!fs.statSync(file).isFile()||fs.statSync(file).size<1)throw new Error('Missing or empty release asset: '+name);
  const hash=await sha(file),part=manifest.parts.find(part=>part.name===name);
  if(name!=='SHA256SUMS.txt'&&checksums.get(name)!==hash)throw new Error('Checksum mismatch: '+name);
  if(part&&(hash!==part.sha256||fs.statSync(file).size!==part.size))throw new Error('Damaged payload part: '+name);
  if((name===installer&&hash!==manifest.installerSha256)||(name==='7za.exe'&&hash!==manifest.extractorSha256))throw new Error('Manifest checksum mismatch: '+name);
  local.push({name,file,hash,size:fs.statSync(file).size});
 }
 const whole=crypto.createHash('sha256');for(const part of manifest.parts)for await(const block of fs.createReadStream(path.join(assetsRoot,part.name)))whole.update(block);
 if(whole.digest('hex')!==manifest.sha256)throw new Error('Combined payload checksum mismatch. Nothing uploaded.');
 console.log(`Verified ${local.length} nonempty assets for Workfolio ${version}.`);
 if(verifyOnly)return;
 const tag='v'+version;
 let remote;
 try{remote=JSON.parse(gh(['release','view',tag,'--json','assets,isDraft']));}catch{
  gh(['release','create',tag,'--draft','--target',target,'--title','Workfolio '+version,'--notes-file',notesFile]);remote={isDraft:true,assets:[]};
 }
 if(!remote.isDraft)throw new Error('This version is already published. Create a new version instead of replacing published binaries.');
 const pending=[];
 for(const asset of local){
  const existing=remote.assets.find(item=>item.name===asset.name);
  if(existing&&existing.size===asset.size&&existing.digest==='sha256:'+asset.hash){console.log('Already uploaded: '+asset.name);continue;}
  pending.push(asset);
 }
 let next=0;
 const workers=await Promise.allSettled(Array.from({length:Math.min(2,pending.length)},async()=>{while(next<pending.length){const asset=pending[next++];await uploadAsset(tag,asset);}}));
 const failure=workers.find(result=>result.status==='rejected');if(failure)throw failure.reason;
 remote=JSON.parse(gh(['release','view',tag,'--json','assets,isDraft']));
 for(const asset of local){const uploaded=remote.assets.find(item=>item.name===asset.name);if(!uploaded||uploaded.size!==asset.size||uploaded.digest!=='sha256:'+asset.hash)throw new Error('Remote asset verification failed: '+asset.name+'. Release remains a draft. Retry this command.');}
 gh(['release','edit',tag,'--notes-file',notesFile,'--draft=false',latest?'--latest':'--latest=false']);
 console.log('Published verified release: https://github.com/airclimber3312/workfolio/releases/tag/'+tag);
})().catch(error=>{console.error(error.message);process.exitCode=1;});
