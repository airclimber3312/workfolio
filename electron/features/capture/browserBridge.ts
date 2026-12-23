import {captureBrowserProfile} from './profile';
import {app,shell,nativeTheme,type BrowserWindow} from 'electron';
import {createServer,type Server} from 'node:http';
import {WebSocketServer,WebSocket} from 'ws';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import type {CaptureSource} from '../../../shared/workspace';
export function captureBridge(window:()=>BrowserWindow|undefined){
 const token=randomBytes(32).toString('hex'),shared=new Map<string,{source:CaptureSource;socket:WebSocket}>(),sessions=new Map<string,{sourceId:string;socket:WebSocket}>();let server:Server|undefined,wss:WebSocketServer|undefined,port=0;
 const send=(value:unknown)=>{const contents=window()?.webContents;if(contents&&!contents.isDestroyed()&&!contents.isCrashed())contents.send('update',value);};
 const changed=()=>send({captureSourcesChanged:true});
 const uuid=z.string().uuid();
 const start=async()=>{
  if(server)return;
  const base=app.isPackaged?path.join(process.resourcesPath,'capture'):path.join(app.getAppPath(),'resources','capture');
  server=createServer((req,res)=>{const pathname=new URL(req.url||'/',`http://127.0.0.1:${port}`).pathname;const name=pathname==='/'?'index.html':pathname==='/capture.js'?'capture.js':pathname==='/capture.css'?'capture.css':'';if(!name){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src blob:; connect-src 'self' ws://127.0.0.1:*; object-src 'none'; frame-ancestors 'none'"});fs.createReadStream(path.join(base,name)).pipe(res);});
  await new Promise<void>((resolve,reject)=>{server!.once('error',reject);server!.listen(0,'127.0.0.1',()=>{port=(server!.address() as {port:number}).port;resolve();});});
  wss=new WebSocketServer({server,maxPayload:1024*1024,verifyClient:(info:{req:import("node:http").IncomingMessage;origin:string})=>{try{return new URL(info.req.url||'/',`http://127.0.0.1:${port}`).searchParams.get('token')===token&&info.origin===`http://127.0.0.1:${port}`;}catch{return false;}}});
  wss.on('connection',socket=>{
   socket.on('error',()=>socket.close());
   socket.on('message',data=>{try{
    const message=JSON.parse(data.toString());
    if(message.type==='shared'){
     const source=z.object({id:uuid,name:z.string().max(200),thumbnail:z.string().max(200000),kind:z.enum(['tab','window']),audioScope:z.enum(['tab','window','none'])}).parse(message.source);
     if(source.audioScope!=='none'&&source.audioScope!==source.kind)throw new Error('Invalid audio scope.');
     const id='browser:'+source.id;shared.set(id,{source:{...source,id},socket});changed();
    }else if(message.type==='removed'){
     const sourceId='browser:'+uuid.parse(message.sourceId);if(shared.get(sourceId)?.socket!==socket)return;shared.delete(sourceId);for(const [sessionId,s] of sessions)if(s.sourceId===sourceId){send({captureSignal:{sessionId,type:'ended'}});sessions.delete(sessionId);}changed();
    }else if(['offer','error'].includes(message.type)){
     const sessionId=uuid.parse(message.sessionId);if(sessions.get(sessionId)?.socket!==socket)return;
     if(message.type==='offer')send({captureSignal:{sessionId,type:'offer',sdp:z.string().max(200000).parse(message.sdp)}});
     else send({captureSignal:{sessionId,type:'error',sdp:z.string().max(500).parse(message.error)}});
    }
   }catch{socket.close(1008,'Invalid capture message');}});
   socket.on('close',()=>{for(const [id,s] of shared)if(s.socket===socket)shared.delete(id);for(const [id,s] of sessions)if(s.socket===socket){send({captureSignal:{sessionId:id,type:'ended'}});sessions.delete(id);}changed();});
  });
 };
 return {
  sources:()=>[...shared.values()].map(s=>s.source),
  has:(id:string)=>shared.has(id),
  source:(id:string)=>shared.get(id)?.source,
  open:async(kind:'tab'|'window',audio:boolean)=>{
   await start();const url=`http://127.0.0.1:${port}/?kind=${kind}&audio=${audio}&theme=${nativeTheme.shouldUseDarkColors?'dark':'light'}#${token}`;
   if(process.env.TRANSCRIBER_CAPTURE_TEST==='1')return url;
   const candidates=[path.join(process.env.ProgramFiles||'C:/Program Files','Google/Chrome/Application/chrome.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Google/Chrome/Application/chrome.exe'),path.join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Microsoft/Edge/Application/msedge.exe'),path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')];
   const chrome=candidates.find(file=>fs.existsSync(file));
   const scopedWindow=kind==='window'&&process.platform==='win32';
   const args=scopedWindow?['--lang=en-US',...(nativeTheme.shouldUseDarkColors?['--force-dark-mode']:[]),'--no-first-run','--no-default-browser-check','--user-data-dir='+captureBrowserProfile(app.getPath('userData'),nativeTheme.shouldUseDarkColors),'--enable-features=ApplicationAudioCaptureWin,ScreenShareDefaultAudioOn','--app='+url]:[ '--lang=en-US',url];
   if(chrome){const child=spawn(chrome,args,{windowsHide:false,shell:false,stdio:'ignore'});child.on('error',()=>void shell.openExternal(url));child.unref();}else await shell.openExternal(url);
   return url;
  },
  request:(sourceId:string,sessionId:string)=>{uuid.parse(sessionId);const selected=shared.get(sourceId);if(!selected||selected.socket.readyState!==WebSocket.OPEN)throw new Error('Share this tab/window in the browser picker again.');if([...sessions.values()].some(s=>s.sourceId===sourceId))throw new Error('This source is already recording.');sessions.set(sessionId,{sourceId,socket:selected.socket});selected.socket.send(JSON.stringify({type:'connect',sourceId:sourceId.slice(8),sessionId}));},
  answer:(sessionId:string,sdp:string)=>{uuid.parse(sessionId);const s=sessions.get(sessionId);if(!s)throw new Error('Browser capture disconnected.');s.socket.send(JSON.stringify({type:'answer',sessionId,sdp:z.string().max(200000).parse(sdp)}));},
  release:(sessionId:string)=>{const s=sessions.get(uuid.parse(sessionId));if(!s)return;if(s.socket.readyState===WebSocket.OPEN)s.socket.send(JSON.stringify({type:'release',sessionId,sourceId:s.sourceId.slice(8)}));sessions.delete(sessionId);shared.delete(s.sourceId);changed();},
  shutdown:()=>{for(const client of wss?.clients||[])client.close();wss?.close();server?.close();shared.clear();sessions.clear();}
 };
}
