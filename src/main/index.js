// 主进程入口：窗口 + IPC + 单安装任务调度。
// 安全基线：contextIsolation 开、nodeIntegration 关、preload 只暴露白名单 API、外链必须 https。
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { loadRecipes } = require('./engine/recipes');
const { runInstall, InstallError } = require('./engine/executor');
const detector = require('./engine/detector');
const { createLogger } = require('./engine/logger');
const { openTerminal } = require('./engine/terminal');

let win = null;
let busyId = null; // 同一时间只允许一个安装任务，避免互相踩 npm 全局目录

const recipes = loadRecipes(path.join(__dirname, '..', 'recipes'));
const states = {}; // id -> { status, version?, error? }

function setState(id, patch) {
  states[id] = { ...states[id], ...patch };
  if (win && !win.isDestroyed()) win.webContents.send('agents:state', { id, ...states[id] });
}

async function detectAll() {
  for (const r of recipes) {
    if (!states[r.id]) states[r.id] = { status: 'checking' };
    try {
      const d = await detector.detectAgent(r);
      setState(r.id, {
        status: d.installed ? (r.postInstall ? 'needs_config' : 'ready') : 'not_installed',
        version: d.version,
      });
    } catch (e) {
      setState(r.id, { status: 'not_installed' });
    }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 740,
    title: 'AI智能体管家',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // preload 只用 electron 官方 API，保持默认沙箱开启
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

ipcMain.handle('agents:list', () => recipes.map((r) => ({
  id: r.id, name: r.name, icon: r.icon || '📦', tagline: r.tagline,
  difficulty: r.difficulty, homepage: r.homepage,
  hasPostInstall: !!r.postInstall,
  ...(states[r.id] || { status: 'checking' }),
})));

ipcMain.handle('agents:install', async (e, id) => {
  if (busyId) {
    // 拒绝时也发事件，否则新打开的安装面板会永远空白（用户以为卡死了）
    const busyMsg = { title: '正在安装别的', detail: '一次只能装一个。先等当前这个装完（或失败）再装下一个。', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'install-failed', error: busyMsg });
    return { ok: false, reason: '一次只能装一个，等当前的装完' };
  }
  const r = recipes.find((x) => x.id === id);
  if (!r) return { ok: false, reason: '没有这个智能体' };
  busyId = id;
  setState(id, { status: 'installing', error: null });
  const logger = createLogger(app.getPath('userData'), id);
  const log = (l) => logger.log(l); // 注意：logger 是对象，log 才是写日志的函数
  log(`=== 开始安装 ${r.name} (v${app.getVersion()}, ${process.platform}) ===`);
  const send = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, ...ev }); };
  try {
    const res = await runInstall(r, {
      emit: send,
      log: (l) => log(l),
      onNotice: (msg) => send({ type: 'notice', message: msg }),
      onDownload: (step, got, total) => send({ type: 'download', got, total }),
    });
    log(`=== 安装成功 ${res.version || ''} ===`);
    setState(id, { status: r.postInstall ? 'needs_config' : 'ready', version: res.version });
  } catch (err) {
    const info = err instanceof InstallError ? err.info : { title: '安装失败', detail: String(err && err.message || err), canRetry: true };
    log(`!!! 安装失败：${info.title} ${info.detail || ''}`);
    setState(id, { status: 'failed', error: info });
    send({ type: 'install-failed', error: info });
  } finally {
    busyId = null;
  }
  return { ok: true };
});

ipcMain.handle('agents:post-install', (e, id) => {
  const r = recipes.find((x) => x.id === id);
  if (r && r.postInstall) {
    openTerminal(process.platform, r.postInstall.command);
    setState(id, { status: 'ready' });
  }
  return { ok: true };
});

ipcMain.handle('agents:refresh', async () => {
  if (busyId) return { ok: false, reason: '安装中，装完再刷新' };
  await detectAll();
  return { ok: true };
});

ipcMain.handle('agents:open-log', (e, id) => {
  const f = createLogger.lastFile(id);
  if (f) shell.showItemInFolder(f);
  return { ok: !!f };
});

ipcMain.handle('app:open-external', (e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('app:env', () => ({ platform: process.platform, appVersion: app.getVersion() }));

app.whenReady().then(() => {
  createWindow();
  detectAll();
});
app.on('window-all-closed', () => app.quit());
