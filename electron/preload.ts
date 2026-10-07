import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopAPI } from '../shared/api';

const api: DesktopAPI = {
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
  enqueue: (paths, settings) => ipcRenderer.invoke('jobs:enqueue', paths, settings),
  jobAction: (id, action, settings) => ipcRenderer.invoke('jobs:action', id, action, settings),
  clearCompleted: () => ipcRenderer.invoke('jobs:clear'),
  transcript: id => ipcRenderer.invoke('transcript:get', id),
  saveTranscript: (id, transcript) => ipcRenderer.invoke('transcript:save', id, transcript),
  openPath: (path, action) => ipcRenderer.invoke('path:open', path, action),
  logs: action => ipcRenderer.invoke('logs', action),
  onUpdate: callback => { const listener = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]) => callback(data); ipcRenderer.on('update', listener); return () => ipcRenderer.removeListener('update', listener); }
};
contextBridge.exposeInMainWorld('desktop', api);
