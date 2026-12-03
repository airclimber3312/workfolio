import {captionPages,timeCaptionPages,type TimedCaptionPage} from '../../../shared/captions';
import {BrowserWindow,screen,nativeTheme} from 'electron';
import {z} from 'zod';
import type {Settings,Transcript} from '../../../shared/schema';

type Handle=(channel:string,callback:(...args:any[])=>any)=>void;

/** Caption windows have no preload, renderer IPC privileges, or media access. */
export function registerTranscriptPlayback(handle:Handle,settings:()=>Settings,read:(id:string)=>Transcript){
 let owner:BrowserWindow|undefined,overlay:BrowserWindow|undefined,fullscreen=false;
 let current:{id:string;time:number}|null=null,transcript:Transcript|undefined,last='',loaded=false;
 let layout:{segment:Transcript['segments'][number];pages?:TimedCaptionPage[]}|undefined;
 const close=()=>{overlay?.destroy();overlay=undefined;layout=undefined;last='';loaded=false;};
 const paint=()=>{
  const target=overlay,time=current?.time;
  if(!target||target.isDestroyed()||!loaded)return;
  const segment=time===undefined?undefined:transcript?.segments.find(segment=>segment.start<=time&&time<segment.end);
  const show=(text:string)=>{
   if(text===last)return;
   last=text;
   void target.webContents.executeJavaScript(`document.getElementById('caption').textContent=${JSON.stringify(text)}`).catch(()=>{});
  };
  if(!segment||time===undefined){show('');return;}
  if(layout?.segment!==segment){
   const next:{segment:typeof segment;pages?:TimedCaptionPage[]}={segment};
   layout=next;
   const prefix=segment.speaker?`${transcript?.speakers[segment.speaker]||segment.speaker}: `:'';
   show('');
   void target.webContents.executeJavaScript(`(()=>{const node=document.getElementById('caption'),context=document.createElement('canvas').getContext('2d');context.font=getComputedStyle(node).font;return (${captionPages.toString()})(${JSON.stringify(prefix+segment.text)},value=>context.measureText(value).width,window.innerWidth-50);})()`).then(pages=>{
    if(overlay!==target||layout!==next)return;
    next.pages=timeCaptionPages(pages,segment,prefix.length);
    paint();
   }).catch(()=>{if(layout===next)layout=undefined;});
   return;
  }
  const pages=layout.pages;
  if(!pages)return;
  let index=pages.length-1;
  while(index>=0&&pages[index].start>time)index--;
  show(pages[index]?.text??'');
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
  if(next?.id!==current?.id){transcript=next?read(next.id):undefined;layout=undefined;}
  current=next;refresh();
 });
 return {
  attach(window:BrowserWindow){owner=window;window.on('enter-html-full-screen',()=>{fullscreen=true;if(current)try{transcript=read(current.id);}catch{current=null;transcript=undefined;}refresh();});window.on('leave-html-full-screen',()=>{fullscreen=false;close();});window.on('closed',()=>{fullscreen=false;close();owner=undefined;});},
  settingsChanged(){close();refresh();},
  transcriptChanged(id:string){if(current?.id===id){transcript=read(id);layout=undefined;paint();}}
 };
}
