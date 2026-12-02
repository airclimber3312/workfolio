import {recordingToolbarHTML} from './toolbarView';
import {BrowserWindow,ipcMain,screen} from 'electron';
import path from 'node:path';
import {z} from 'zod';
export const toolbarRows=z.array(z.object({id:z.string().uuid(),name:z.string().max(160),paused:z.boolean(),busy:z.boolean(),microphoneMuted:z.boolean().optional()}).strict()).max(8);
export function createRecordingToolbar(main:()=>BrowserWindow|undefined,control:(value:{id:string;action:'pause'|'resume'|'stop'|'mute'|'unmute'})=>void){
 let bar:BrowserWindow|undefined,rows:z.infer<typeof toolbarRows>=[],dismissed=false;
 ipcMain.handle('recording:toolbar-action',(event,id,action)=>{
  if(!bar||event.sender!==bar.webContents||event.senderFrame!==bar.webContents.mainFrame)throw new Error('Untrusted toolbar sender.');
  const command=z.enum(['pause','resume','stop','mute','unmute','open','hide']).parse(action);
  if(command==='hide'){dismissed=true;bar.hide();return;}
  if(command==='open'){const window=main();if(window?.isMinimized())window.restore();window?.show();window?.focus();return;}
  const row=rows.find(row=>row.id===z.string().uuid().parse(id));if(!row||row.busy)throw new Error('Recording controls are unavailable.');
  if((command==='mute'||command==='unmute')&&row.microphoneMuted===undefined)throw new Error('Microphone capture is unavailable.');
  control({id:row.id,action:command});
 });
 return {update(value:unknown,enabled:boolean){
  rows=toolbarRows.parse(value);
  if(!rows.length||!enabled){bar?.hide();if(!rows.length)dismissed=false;return;}
  const width=rows[0].microphoneMuted===undefined?132:164;
  if(!bar||bar.isDestroyed()){
   const area=screen.getPrimaryDisplay().workArea;
   bar=new BrowserWindow({width,height:46,x:area.x+area.width-width-20,y:area.y+area.height-66,frame:false,resizable:false,alwaysOnTop:true,skipTaskbar:true,show:false,transparent:true,hasShadow:false,backgroundColor:'#00000000',webPreferences:{preload:path.join(__dirname,'toolbarPreload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
   bar.setAlwaysOnTop(true,'screen-saver');bar.setContentProtection(true);bar.webContents.setWindowOpenHandler(()=>({action:'deny'}));bar.webContents.on('will-navigate',event=>event.preventDefault());
   bar.on('close',event=>{event.preventDefault();dismissed=true;bar?.hide();});

   bar.webContents.once('did-finish-load',()=>bar?.webContents.send('recording:toolbar-rows',rows));void bar.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(recordingToolbarHTML));
  }
  const bounds=bar.getBounds();
  if(bounds.width!==width){
   const area=screen.getDisplayMatching(bounds).workArea;
   bar.setBounds({...bounds,x:Math.max(area.x,bounds.x+bounds.width-width),width});
  }
  bar.webContents.send('recording:toolbar-rows',rows);if(!dismissed){bar.showInactive();bar.setAlwaysOnTop(true,'screen-saver');}
 },destroy(){bar?.destroy();bar=undefined;}};
}
