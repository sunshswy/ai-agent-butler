// preload：只暴露白名单 API，渲染进程拿不到 Node 能力。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('butler', {
  listAgents: () => ipcRenderer.invoke('agents:list'),
  installAgent: (id) => ipcRenderer.invoke('agents:install', id),
  uninstallAgent: (id) => ipcRenderer.invoke('agents:uninstall', id),
  cancelInstall: () => ipcRenderer.invoke('agents:cancel'),
  launchAgent: (id) => ipcRenderer.invoke('agents:launch', id),
  loginAgent: (id) => ipcRenderer.invoke('agents:login', id),
  openLog: (id) => ipcRenderer.invoke('agents:open-log', id),
  refresh: () => ipcRenderer.invoke('agents:refresh'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  env: () => ipcRenderer.invoke('app:env'),
  remoteInfo: () => ipcRenderer.invoke('app:remote-info'),
  statsPing: () => ipcRenderer.invoke('app:stats-ping'),
  about: () => ipcRenderer.invoke('app:about'),
  diagnose: () => ipcRenderer.invoke('app:diagnose'),
  copyText: (text) => ipcRenderer.invoke('app:copy', text),
  onProgress: (cb) => ipcRenderer.on('install:progress', (e, ev) => cb(ev)),
  onState: (cb) => ipcRenderer.on('agents:state', (e, st) => cb(st)),
  onCatalogReplaced: (cb) => ipcRenderer.on('agents:catalog-replaced', (e, list) => cb(list)),
});
