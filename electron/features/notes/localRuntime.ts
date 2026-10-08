import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn,execFile,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {promisify} from 'node:util';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ModelDownload} from '../../../shared/workspace';
const run=promisify(execFile);

export function runtimeAsset(release:any){
 if(!/^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(release.tag_name))throw new Error('Invalid official runtime version.');
 const asset=release.assets?.find((a:any)=>a.name==='ollama-windows-amd64.zip');
 if(!asset||!/^sha256:[a-f0-9]{64}$/.test(asset.digest)||asset.browser_download_url!==`https://github.com/ollama/ollama/releases/download/${release.tag_name}/ollama-windows-amd64.zip`||!Number.isSafeInteger(asset.size)||asset.size<1||asset.size>8*1024**3)throw new Error('Official runtime metadata is missing its verified download.');
 return {version:release.tag_name,url:asset.browser_download_url,sha256:asset.digest.slice(7),size:asset.size};
}
export class LocalNoteRuntime {
 private child?:ChildProcessWithoutNullStreams;
 private pending?:Promise<void>;
 private closed=false;
 private abort=new AbortController();
 constructor(private root:string,private progress:(download:ModelDownload)=>void,private log:(message:string)=>void){}
 private async reachable(){
  try{const result=await fetch('http://127.0.0.1:11434/api/version',{redirect:'error',signal:AbortSignal.timeout(2000)});return result.ok&&typeof (await result.json()).version==='string';}catch{return false;}
 }
 async ensure(download=false){
  if(this.closed)throw new Error('Application is shutting down.');
  if(this.pending)return this.pending;
  this.pending=this.prepare(download);try{await this.pending;}finally{this.pending=undefined;}
 }
 private executable(){
  const directory=path.join(this.root,'note-runtime');
  try{const active=JSON.parse(fs.readFileSync(path.join(directory,'active.json'),'utf8'));if(/^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(active.version)){const file=path.join(directory,'ollama-'+active.version,'ollama.exe');if(fs.statSync(file).isFile())return file;}}catch{}
  if(process.env.LOCALAPPDATA){const file=path.join(process.env.LOCALAPPDATA,'Programs','Ollama','ollama.exe');if(fs.existsSync(file)&&fs.statSync(file).isFile())return file;}
  return undefined;
 }
 private async prepare(download:boolean){
  if(await this.reachable())return;
  let executable=this.executable();
  if(!executable){
   if(!download)throw new Error('The local AI engine is not installed. Click Install engine & download model to set it up automatically. Qwen works without this extra engine.');
   executable=await this.install();
  }
  if(this.closed)throw new Error('Application is shutting down.');
  this.log('Meeting AI starting the local runtime (cloud disabled).');
  const directory=path.dirname(executable),managed=directory.startsWith(path.join(this.root,'note-runtime')+path.sep);
  const child=spawn(executable,['serve'],{cwd:directory,windowsHide:true,shell:false,env:{...process.env,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_NO_CLOUD:'1',...(managed?{OLLAMA_MODELS:path.join(this.root,'notes-ollama-models')}:{})}});
  this.child=child;child.stdout.on('data',()=>{});let error='';child.on('error',e=>{error=e.message;});child.stderr.on('data',chunk=>{error=(error+chunk.toString()).slice(-2000);});
  child.on('exit',()=>{if(this.child===child)this.child=undefined;});
  for(let attempt=0;attempt<90;attempt++){
   if(this.closed)throw new Error('Application is shutting down.');
   if(await this.reachable())return;
   if(child.exitCode!==null||child.signalCode!==null||error.includes('ENOENT'))break;
   await new Promise(resolve=>setTimeout(resolve,500));
  }
  this.stopChild();throw new Error('The local AI engine could not start. '+error.slice(-500));
 }
 private async install(){
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Automatic local-engine installation currently supports Windows x64. Install and start Ollama manually on this platform.');
  const directory=path.join(this.root,'note-runtime');fs.mkdirSync(directory,{recursive:true});
  if(fs.lstatSync(directory).isSymbolicLink())throw new Error('Local runtime directory must not be a symbolic link.');
  this.log('Meeting AI checking the official local-runtime download.');
  const response=await fetch('https://api.github.com/repos/ollama/ollama/releases/latest',{headers:{Accept:'application/vnd.github+json'},signal:this.abort.signal});
  if(!response.ok)throw new Error(`Could not check the official local runtime (HTTP ${response.status}). Try again later.`);
  const asset=runtimeAsset(await response.json()),archive=path.join(directory,'ollama-'+asset.version+'.zip'),part=archive+'.part',id='notes-local-engine';let received=0;
  const report=(status:ModelDownload['status'])=>this.progress({id,name:'Local note engine '+asset.version,received,total:asset.size,status});
  try{
   if(!fs.existsSync(archive)){
    received=fs.existsSync(part)?fs.statSync(part).size:0;
    if(received>asset.size){fs.unlinkSync(part);received=0;}
    if(received<asset.size){
     const transfer=await fetch(asset.url,{headers:received?{Range:`bytes=${received}-`}:{},signal:this.abort.signal});
     if(!transfer.ok||!transfer.body)throw new Error(`Local engine download failed (HTTP ${transfer.status}).`);
     const resume=received>0&&transfer.status===206&&transfer.headers.get('content-range')?.startsWith(`bytes ${received}-`);
     if(!resume)received=0;
     const stream=Readable.fromWeb(transfer.body as any);let last=0;report('downloading');
     stream.on('data',chunk=>{received+=chunk.length;if(Date.now()-last>250){last=Date.now();report('downloading');}});
     await pipeline(stream,fs.createWriteStream(part,{flags:resume?'a':'w'}));
    }
    if(fs.statSync(part).size!==asset.size)throw new Error('Local engine download is incomplete. Retry to resume.');
    const hash=createHash('sha256');for await(const chunk of fs.createReadStream(part))hash.update(chunk);
    if(hash.digest('hex')!==asset.sha256){fs.unlinkSync(part);throw new Error('Local engine checksum did not match. Retry the download.');}
    fs.renameSync(part,archive);
   }
   if(fs.statSync(archive).size!==asset.size)throw new Error('Local runtime archive size does not match the official download.');
   const archiveHash=createHash('sha256');for await(const chunk of fs.createReadStream(archive))archiveHash.update(chunk);
   if(archiveHash.digest('hex')!==asset.sha256){fs.unlinkSync(archive);throw new Error('Local runtime archive checksum did not match. Retry the download.');}
   this.log('Meeting AI unpacking the verified local runtime.');
   const staging=path.join(directory,'install-'+randomUUID()),target=path.join(directory,'ollama-'+asset.version);fs.mkdirSync(staging);
   try{
    // Validate every ZIP entry before extracting; all destinations stay in this new folder.
    await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Add-Type -AssemblyName System.IO.Compression.FileSystem; $base=[IO.Path]::GetFullPath($env:WORKFOLIO_AI_DESTINATION)+[IO.Path]::DirectorySeparatorChar; $zip=[IO.Compression.ZipFile]::OpenRead($env:WORKFOLIO_AI_ARCHIVE); try { foreach($entry in $zip.Entries) { if([IO.Path]::IsPathRooted($entry.FullName) -or (($entry.ExternalAttributes -shr 16) -band 61440) -eq 40960) { throw 'Unsafe runtime archive entry' }; $file=[IO.Path]::GetFullPath((Join-Path $base $entry.FullName)); if(!$file.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)) { throw 'Runtime archive escapes destination' } } } finally { $zip.Dispose() }; [IO.Compression.ZipFile]::ExtractToDirectory($env:WORKFOLIO_AI_ARCHIVE,$env:WORKFOLIO_AI_DESTINATION)"],{windowsHide:true,timeout:300000,env:{...process.env,WORKFOLIO_AI_ARCHIVE:archive,WORKFOLIO_AI_DESTINATION:staging}});
    if(!fs.existsSync(path.join(staging,'ollama.exe')))throw new Error('The local runtime archive is missing its executable.');
    if(fs.existsSync(target))throw new Error('An incomplete local runtime folder already exists. Check Diagnostics.');
    fs.renameSync(staging,target);fs.writeFileSync(path.join(directory,'active.json'),JSON.stringify({version:asset.version}));
   }finally{if(fs.existsSync(staging))fs.rmSync(staging,{recursive:true,force:true});}
   received=asset.size;report('completed');fs.unlinkSync(archive);return path.join(target,'ollama.exe');
  }catch(error){report('interrupted');throw error;}
 }
 private stopChild(){const child=this.child;this.child=undefined;if(child&&child.exitCode===null){if(process.platform==='win32'&&child.pid)spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,shell:false});else child.kill('SIGTERM');}return child;}
 stop(){this.closed=true;this.abort.abort();return this.stopChild();}
}
