import {captionPages} from '../../../shared/captions';
import {BrowserWindow,screen,nativeTheme} from 'electron';
import {z} from 'zod';
import type {Settings,Transcript} from '../../../shared/schema';

type Handle=(channel:string,callback:(...args:any[])=>any)=>void;

/** Caption windows have no preload, renderer IPC privileges, or media access. */
export function registerTranscriptPlayback(handle:Handle,settings:()=>Settings,read:(id:string)=>Transcript){
 let owner:BrowserWindow|undefined,overlay:BrowserWindow|undefined,fullscreen=false;
 let current:{id:string;time:number}|null=null,transcript:Transcript|undefined,last='',loaded=false;
 const close=()=>{overlay?.destroy();overlay=undefined;last='';loaded=false;};
 const paint=()=>{
  if(!overlay||overlay.isDestroyed()||!loaded)return;
  const segment=transcript?.segments.find(segment=>current&&segment.start<=current.time&&current.time<segment.end);
  const text=segment?(segment.speaker?`${transcript?.speakers[segment.speaker]||segment.speaker}: `:'')+segment.text:'';
  const progress=segment?Math.max(0,Math.min(.999999,(current!.time-segment.start)/Math.max(.001,segment.end-segment.start))):0;
  const key=text+'|'+progress;if(key===last)return;last=key;
  void overlay.webContents.executeJavaScript(`(()=>{const node=document.getElementById('caption'),context=document.createElement('canvas').getContext('2d');context.font=getComputedStyle(node).font;const pages=(${captionPages.toString()})(${JSON.stringify(text)},value=>context.measureText(value).width,window.innerWidth-50);node.textContent=pages[Math.min(pages.length-1,Math.floor(${progress}*pages.length))]||'';})()`).catch(()=>{});
 };
 const refresh=()=>{
  const config=settings();
  if(!fullscreen||!current||!config.fullscreenCaptions||!owner||owner.isDestroyed()){close();return;}
  if(!overlay){
   const bounds=screen.getDisplayMatching(owner.getBounds()).bounds,width=Math.min(680,bounds.width-40),height=130;
   overlay=new BrowserWindow({width,height,x:Math.round(bounds.x+(bounds.width-width)/2),y:config.captionPosition==='top'?bounds.y+32:bounds.y+bounds.height-height-85,show:false,frame:false,transparent:true,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,fullscreenable:false,title:'Transcript captions',webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
   overlay.setAlwaysOnTop(true,'screen-saver');overlay.setIgnoreMouseEvents(true);
   overlay.webContents.setWindowOpenHandler(()=>({action:'deny'}));overlay.webContents.on('will-navigate',event=>event.preventDefault());
   const dark=config.theme==='dark'||config.theme==='system'&&nativeTheme.shouldUseDarkColors;
   const html=`<!doctype html><html lang="en"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>html,body{margin:0;background:transparent;font-family:Segoe UI,sans-serif}#caption{box-sizing:border-box;margin:5px;padding:12px 20px;border-radius:14px;background:${dark?'#171a2780':'#ffffff80'};color:${dark?'#f1f2f8':'#24263e'};font-size:${config.captionFontSize}px;line-height:1.35;text-align:center;white-space:pre-line;overflow:hidden;text-shadow:0 1px 2px #0004;box-shadow:0 3px 15px #0004}#caption:empty{display:none}</style><div id="caption" role="status"></div></html>`;
   const created=overlay;created.webContents.once('did-finish-load',()=>{if(overlay===created){loaded=true;paint();created.showInactive();}});
   void created.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).catch(()=>{if(overlay===created)close();});
  }
  paint();
 };
 handle('transcript:playback',value=>{
  const next=z.object({id:z.string().uuid(),time:z.number().finite().min(0).max(1e9)}).strict().nullable().parse(value);
  if(next?.id!==current?.id){transcript=next?read(next.id):undefined;last='';}
  current=next;refresh();
 });
 return {
  attach(window:BrowserWindow){owner=window;window.on('enter-html-full-screen',()=>{fullscreen=true;if(current)try{transcript=read(current.id);}catch{current=null;transcript=undefined;}refresh();});window.on('leave-html-full-screen',()=>{fullscreen=false;close();});window.on('closed',()=>{fullscreen=false;close();owner=undefined;});},
  settingsChanged(){close();refresh();},
  transcriptChanged(id:string){if(current?.id===id){transcript=read(id);paint();}}
 };
}
