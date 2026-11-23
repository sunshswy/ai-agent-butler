// preload：只暴露白名单 API，渲染进程拿不到 Node 能力。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('butler', {
  listAgents: () => ipcRenderer.invoke('agents:list'),
  installAgent: (id) => ipcRenderer.invoke('agents:install', id),
  postInstall: (id) => ipcRenderer.invoke('agents:post-install', id),
  openLog: (id) => ipcRenderer.invoke('agents:open-log', id),
  refresh: () => ipcRenderer.invoke('agents:refresh'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  env: () => ipcRenderer.invoke('app:env'),
  onProgress: (cb) => ipcRenderer.on('install:progress', (e, ev) => cb(ev)),
  onState: (cb) => ipcRenderer.on('agents:state', (e, st) => cb(st)),
});
