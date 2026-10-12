import {contextBridge,ipcRenderer} from 'electron';
contextBridge.exposeInMainWorld('recordingControls',{
 action:(id:string,action:string)=>ipcRenderer.invoke('recording:toolbar-action',id,action),
 onRows:(callback:(rows:unknown)=>void)=>ipcRenderer.on('recording:toolbar-rows',(_event,rows)=>callback(rows))
});
