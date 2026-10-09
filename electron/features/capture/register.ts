import {desktopCapturer,shell,type BrowserWindow} from 'electron';
import {z} from 'zod';
import {captureBridge} from './browserBridge';

export function registerCapture(handle:(channel:string,callback:(...args:any[])=>any)=>void,window:()=>BrowserWindow|undefined){
 const id=z.string().uuid();
 let sources=new Map<string,Electron.DesktopCapturerSource>();
 const bridge=captureBridge(window);
 handle('capture:browser:open',(kind,audio)=>bridge.open(z.enum(['tab','window']).parse(kind),z.boolean().parse(audio)));
 handle('capture:browser:request',(sourceId,sessionId)=>bridge.request(z.string().max(100).parse(sourceId),id.parse(sessionId)));
 handle('capture:browser:answer',(sessionId,sdp)=>bridge.answer(id.parse(sessionId),z.string().max(200000).parse(sdp)));
 handle('capture:browser:release',sessionId=>bridge.release(id.parse(sessionId)));
 let chosen:{id:string;audio:boolean;expires:number}|undefined;
 handle('capture:sources',async()=>{
  const list=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:400,height:240},fetchWindowIcons:false});
  sources=new Map(list.map(s=>[s.id,s]));
  return [...list.filter(s=>s.name!=='Workfolio').map(s=>({id:s.id,name:s.name,thumbnail:s.thumbnail.toDataURL(),kind:'screen'})),...bridge.sources()];
 });
 handle('capture:prepare',(sourceId,audio)=>{const source=z.string().max(200).parse(sourceId);if(!sources.has(source))throw new Error('Refresh the capture sources.');const systemAudio=z.boolean().parse(audio);if(!source.startsWith('screen:'))throw new Error('Choose a window through the Window picker.');chosen={id:source,audio:systemAudio,expires:Date.now()+30000};});
 handle('capture:systemAudio',async()=>{
  const list=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1,height:1}});
  const source=list[0];if(!source)throw new Error('System audio capture is unavailable.');
  sources.set(source.id,source);chosen={id:source.id,audio:true,expires:Date.now()+30000};
 });
 handle('capture:soundSettings',async()=>{if(process.platform!=='win32')throw new Error('Windows Sound settings is only available on Windows.');await shell.openExternal('ms-settings:sound');});
 const attach=()=>{
  const w=window();if(!w)return;
  w.webContents.session.setDisplayMediaRequestHandler((request,callback)=>{
   const selection=chosen;chosen=undefined;
   const source=selection&&selection.expires>Date.now()?sources.get(selection.id):undefined;
   if(request.frame!==w.webContents.mainFrame||!source){callback({});return;}
   callback({video:source,...(selection?.audio?{audio:'loopback' as const}:{})});
  });
  w.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>{
   callback(contents===w.webContents&&details.isMainFrame&&(permission==='media'||permission==='display-capture'||permission==='fullscreen'));
  });
  w.webContents.session.setPermissionCheckHandler((contents,permission)=>contents===w.webContents&&(permission==='media'||permission==='display-capture'||permission==='fullscreen'));
 };
 return {attach,bridge};
}
