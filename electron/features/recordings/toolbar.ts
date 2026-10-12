import {BrowserWindow,ipcMain,screen,nativeTheme} from 'electron';
import path from 'node:path';
import {z} from 'zod';
export const toolbarRows=z.array(z.object({id:z.string().uuid(),name:z.string().max(160),paused:z.boolean(),busy:z.boolean()}).strict()).max(8);
export function createRecordingToolbar(main:()=>BrowserWindow|undefined,control:(value:{id:string;action:'pause'|'resume'|'stop'})=>void){
 let bar:BrowserWindow|undefined,rows:z.infer<typeof toolbarRows>=[],dismissed=false;
 ipcMain.handle('recording:toolbar-action',(event,id,action)=>{
  if(!bar||event.sender!==bar.webContents||event.senderFrame!==bar.webContents.mainFrame)throw new Error('Untrusted toolbar sender.');
  const command=z.enum(['pause','resume','stop','open','hide']).parse(action);
  if(command==='hide'){dismissed=true;bar.hide();return;}
  if(command==='open'){const window=main();if(window?.isMinimized())window.restore();window?.show();window?.focus();return;}
  const row=rows.find(row=>row.id===z.string().uuid().parse(id));if(!row||row.busy)throw new Error('Recording controls are unavailable.');
  control({id:row.id,action:command});
 });
 return {update(value:unknown,enabled:boolean){
  rows=toolbarRows.parse(value);
  if(!rows.length||!enabled){bar?.hide();if(!rows.length)dismissed=false;return;}
  if(!bar||bar.isDestroyed()){
   const area=screen.getPrimaryDisplay().workArea;
   bar=new BrowserWindow({width:156,height:48,x:area.x+area.width-176,y:area.y+area.height-68,frame:false,resizable:false,alwaysOnTop:true,skipTaskbar:true,show:false,backgroundColor:nativeTheme.shouldUseDarkColors?'#1c2030':'#ffffff',webPreferences:{preload:path.join(__dirname,'toolbarPreload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
   bar.setAlwaysOnTop(true,'screen-saver');bar.setContentProtection(true);bar.webContents.setWindowOpenHandler(()=>({action:'deny'}));bar.webContents.on('will-navigate',event=>event.preventDefault());
   bar.on('close',event=>{event.preventDefault();dismissed=true;bar?.hide();});
   const html=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>body{box-sizing:border-box;margin:0;padding:6px;display:flex;justify-content:center;gap:6px;overflow:hidden;-webkit-app-region:drag;color:${nativeTheme.shouldUseDarkColors?'#eee':'#202338'};background:${nativeTheme.shouldUseDarkColors?'#1c2030':'#fff'}}button{-webkit-app-region:no-drag;display:grid;place-items:center;width:40px;height:36px;border-radius:7px;border:1px solid #85859a;background:transparent;color:inherit;cursor:pointer}button:disabled{opacity:.4}svg{width:18px;height:18px;fill:currentColor}#stop{color:#dc4654}</style><button id="pause" aria-label="Pause" title="Pause recording"><svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg></button><button id="stop" aria-label="Stop" title="Stop recording"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg></button><button aria-label="Open Workfolio" title="Open main window" onclick="recordingControls.action('','open')"><svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M3 4h18v16H3zM3 9h18M8 9v11"/></svg></button><script>let row;recordingControls.onRows(rows=>{row=rows[0];if(!row)return;const button=document.getElementById('pause');button.setAttribute('aria-label',row.paused?'Resume':'Pause');button.title=(row.paused?'Resume ':'Pause ')+row.name;button.disabled=row.busy;button.innerHTML=row.paused?'<svg viewBox="0 0 24 24"><path d="m7 4 14 8-14 8z"/></svg>':'<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg>';document.getElementById('stop').disabled=row.busy;document.getElementById('stop').title='Stop '+row.name;});document.getElementById('pause').onclick=()=>recordingControls.action(row.id,row.paused?'resume':'pause');document.getElementById('stop').onclick=()=>recordingControls.action(row.id,'stop');</script>`;
   bar.webContents.once('did-finish-load',()=>bar?.webContents.send('recording:toolbar-rows',rows));void bar.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  }
  bar.setSize(156,48);bar.webContents.send('recording:toolbar-rows',rows);if(!dismissed){bar.showInactive();bar.setAlwaysOnTop(true,'screen-saver');}
 },destroy(){bar?.destroy();bar=undefined;}};
}
