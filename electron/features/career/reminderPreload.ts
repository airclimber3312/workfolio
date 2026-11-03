import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("interviewReminder", {
  onData: (callback: (value: unknown) => void) => ipcRenderer.on("interview:reminder:data", (_event, value) => callback(value)),
  action: (action: string, text?: string) => ipcRenderer.invoke("interview:reminder:action", { action, text }),
});
