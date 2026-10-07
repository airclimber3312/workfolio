import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopAPI } from '../shared/api';

const api: DesktopAPI = {
  live:{
   sources:()=>ipcRenderer.invoke('live:sources'),
   sessions:()=>ipcRenderer.invoke('live:sessions'),
   start:input=>ipcRenderer.invoke('live:start',input),
   action:(id,action,value)=>ipcRenderer.invoke('live:action',id,action,value),
   video:(id,bytes)=>ipcRenderer.invoke('live:video',id,bytes),
   armDisplay:source=>ipcRenderer.invoke('live:display',source),
   recordingAction:(id,action)=>ipcRenderer.invoke('live:recording',id,action),
   pairing:()=>ipcRenderer.invoke('live:pairing'),
   onUpdate:callback=>{const listener=(_event:Electron.IpcRendererEvent,row:any)=>callback(row);ipcRenderer.on('live:update',listener);return()=>ipcRenderer.removeListener('live:update',listener);}
  },
  workspace: {
    overview:(profileId,start,end)=>ipcRenderer.invoke('workspace:overview',profileId,start,end),
    preferences:()=>ipcRenderer.invoke('workspace:preferences'),
    savePreferences:value=>ipcRenderer.invoke('workspace:preferences-save',value),
    reviewTranscript:id=>ipcRenderer.invoke('workspace:review-transcript',id),
    list: query => ipcRenderer.invoke('workspace:list', query),
    get: (entity,id) => ipcRenderer.invoke('workspace:get',entity,id),
    save: (entity,value) => ipcRenderer.invoke('workspace:save',entity,value),
    remove: (entity,id) => ipcRenderer.invoke('workspace:remove',entity,id),
    search: (query,profileId) => ipcRenderer.invoke('workspace:search',query,profileId),
    openUrl: url => ipcRenderer.invoke('workspace:url',url),
    mailAction: (id,action) => ipcRenderer.invoke('workspace:mail-action',id,action),
    sendMail: input => ipcRenderer.invoke('workspace:mail-send',input),
    selectAttachments: () => ipcRenderer.invoke('workspace:attachments-select'),
    downloadAttachment: id => ipcRenderer.invoke('workspace:attachment-download',id),
    calendarAction: (action,event,response) => ipcRenderer.invoke('workspace:calendar-action',action,event,response),
    onUpdate: callback => {const listener=(_event:Electron.IpcRendererEvent,entity:any)=>callback(entity);ipcRenderer.on('workspace:update',listener);return()=>ipcRenderer.removeListener('workspace:update',listener);}
  },
  accounts: {
    configuration: () => ipcRenderer.invoke('accounts:configuration'),
    saveConfiguration: value => ipcRenderer.invoke('accounts:configure', value),
    list: () => ipcRenderer.invoke('accounts:list'),
    profiles: () => ipcRenderer.invoke('accounts:profiles'),
    connect: value => ipcRenderer.invoke('accounts:connect', value),
    action: (id, action) => ipcRenderer.invoke('accounts:action', id, action),
    settings: value => ipcRenderer.invoke('accounts:settings', value),
    onUpdate: callback => {const listener=()=>callback();ipcRenderer.on('accounts:update',listener);return()=>ipcRenderer.removeListener('accounts:update',listener);}
  },
  bootstrap: () => ipcRenderer.invoke('bootstrap'),
  selectFiles: () => ipcRenderer.invoke('files:select'),
  addFiles: paths => ipcRenderer.invoke('files:add', paths),
  droppedPath: file => webUtils.getPathForFile(file),
  selectDirectory: () => ipcRenderer.invoke('directory:select'),
  saveSettings: settings => ipcRenderer.invoke('settings:save', settings),
  copyText: text => ipcRenderer.invoke('clipboard:write', text),
  settingsFile: action => ipcRenderer.invoke('settings:file', action),
  token: (action, value) => ipcRenderer.invoke('token', action, value),
  system: () => ipcRenderer.invoke('system'),
  models: () => ipcRenderer.invoke('models'),
  deleteModel: name => ipcRenderer.invoke('models:delete', name),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  enqueue: (paths, settings, profileId) => ipcRenderer.invoke('jobs:enqueue', paths, settings, profileId),
  jobAction: (id, action, settings) => ipcRenderer.invoke('jobs:action', id, action, settings),
  clearCompleted: () => ipcRenderer.invoke('jobs:clear'),
  transcript: id => ipcRenderer.invoke('transcript:get', id),
  saveTranscript: (id, transcript) => ipcRenderer.invoke('transcript:save', id, transcript),
  openPath: (path, action) => ipcRenderer.invoke('path:open', path, action),
  logs: action => ipcRenderer.invoke('logs', action),
  onUpdate: callback => { const listener = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]) => callback(data); ipcRenderer.on('update', listener); return () => ipcRenderer.removeListener('update', listener); }
};
contextBridge.exposeInMainWorld('desktop', api);
