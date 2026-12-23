// 主进程入口：窗口 + IPC + 单安装任务调度。
// 安全基线：contextIsolation 开、nodeIntegration 关、preload 只暴露白名单 API、外链必须 https。
const { app, BrowserWindow, ipcMain, shell, net, clipboard } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadRecipes, extraDirsFor, launchCommand, uninstallStepsFor, latestSourceFor } = require('./engine/recipes');
const { runInstall, runUninstall, InstallError } = require('./engine/executor');
const { isNewer } = require('./engine/nodeversion');
const { parseRemoteCatalog } = require('./engine/catalog-remote');
const { parseNotice, parseAppUpdate } = require('./engine/remote-config');
const detector = require('./engine/detector');
const { createLogger } = require('./engine/logger');
const { openTerminal, ensureWorkspace } = require('./engine/terminal');
const { runDiagnostics, formatDiagnostics } = require('./engine/diagnostics');

let win = null;
let busyId = null;            // 同一时间只允许一个安装任务，避免互相踩 npm 全局目录
let currentAbort = null;      // 正在安装的任务的取消控制器

// 远程内容通道：已定址 ai.whzr.cn（已备案子域名）。文件还没上传时拉取失败 → 静默回退，不影响使用；
// 用户把 JSON 传上去的那一刻，已发出的软件自动接通（这就是不发版也能上新/换广告的机制）。
const REMOTE_CATALOG_URL = process.env.BUTLER_CATALOG_URL || 'https://ai.whzr.cn/catalog.json';
// 公告/推广位：启动时拉一条内容展示（推广必带"推广"角标）。改内容改服务器上的 JSON 即可实时生效。
const REMOTE_NOTICE_URL = process.env.BUTLER_NOTICE_URL || 'https://ai.whzr.cn/notice.json';
// 管家自更新检查：启动时问一次"最新版是多少"，有新版就在界面提示下载链接。
const REMOTE_UPDATE_URL = process.env.BUTLER_UPDATE_URL || 'https://ai.whzr.cn/latest.json';
// 匿名统计接收端（界面开关默认关，开启也只在发送成功时有意义；第一期可直接看 nginx 日志）。
const STATS_URL = process.env.BUTLER_STATS_URL || 'https://ai.whzr.cn/ping';
// 官网/下载页地址（界面底部入口）。
const WEBSITE_URL = process.env.BUTLER_WEBSITE_URL || 'https://ai.whzr.cn/download/';
// 公众号二维码图片（"关于"弹窗展示）。用户把二维码上传为站点根目录 qr-gzh.png 即生效。
const ABOUT_QR_URL = process.env.BUTLER_ABOUT_QR_URL || 'https://ai.whzr.cn/qr-gzh.png';

let recipes = loadRecipes(path.join(__dirname, '..', 'recipes'));
const states = {};            // id -> { status, version?, error?, login? }
const platKey = () => (process.platform === 'darwin' ? 'mac' : 'win');

// 联网走 Chromium 的 net.fetch：跟随系统代理，和浏览器、PowerShell 的行为一致。
// 必须在 app ready 之后才能用，所以按需创建。
let appNet = null;
function getNet() {
  if (appNet) return appNet;
  appNet = {
    async fetchText(url, { timeoutMs = 20000 } = {}) {
      const r = await net.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}: ${url}`); e.code = `HTTP_${r.status}`; throw e; }
      return r.text();
    },
    async downloadFile(url, dest, { onProgress, signal } = {}) {
      const r = await net.fetch(url, { cache: 'no-store', signal });
      if (!r.ok || !r.body) { const e = new Error(`HTTP ${r.status}: ${url}`); e.code = `HTTP_${r.status}`; throw e; }
      const total = +r.headers.get('content-length') || 0;
      let got = 0;
      const reader = r.body.getReader();
      const out = fs.createWriteStream(dest);
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += value.length;
          if (onProgress) onProgress(got, total);
          if (!out.write(Buffer.from(value))) await new Promise((res) => out.once('drain', res));
        }
        await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
      } catch (e) {
        out.destroy();
        try { fs.unlinkSync(dest); } catch { /* 没产生文件就算了 */ }
        throw e;
      }
      return dest;
    },
    async probeUrl(url, timeoutMs = 6000) {
      const t0 = Date.now();
      try {
        const r = await net.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
        if (r.body) await r.body.cancel().catch(() => {});
        return { ok: true, status: r.status, ms: Date.now() - t0 };
      } catch (e) {
        // 超时统一给 TIMEOUT，其他给简短原因（net.fetch 的报错形如 net::ERR_NAME_NOT_RESOLVED）
        const error = e && e.name === 'TimeoutError' ? 'TIMEOUT' : String((e && (e.code || e.message)) || 'ERROR').replace(/^net::/, '');
        return { ok: false, error, ms: Date.now() - t0 };
      }
    },
  };
  return appNet;
}

function setState(id, patch) {
  states[id] = { ...states[id], ...patch };
  if (win && !win.isDestroyed()) win.webContents.send('agents:state', { id, ...states[id] });
}

function publicRecipe(r) {
  const isApp = r.type === 'app'; // 导航卡没有 verify/launch，不能用 launchCommand
  return {
    id: r.id, type: r.type || 'cli', name: r.name, icon: r.icon || '📦', vendor: r.vendor || '', tagline: r.tagline,
    difficulty: isApp ? null : r.difficulty, region: r.region, account: r.account, free: r.free === undefined ? null : r.free,
    featured: !!r.featured, homepage: r.homepage || '', launch: isApp ? '' : launchCommand(r),
    loginCommand: r.postInstall ? r.postInstall.command : null,
    loginGuide: r.postInstall ? r.postInstall.guide : '',
    hasLoginCheck: !!(r.loginCheck && r.loginCheck.command),
    usage: (r.usage && Array.isArray(r.usage.steps)) ? r.usage.steps : [],
    notice: r.notice || '',
    canUninstall: !!uninstallStepsFor(r, process.platform),
    ...(states[r.id] || { status: 'checking', login: 'unknown', update: null }),
  };
}

// 查最新版本号：npm 安装的查注册表 /latest；官方脚本安装的查配方给的 latestUrl（纯文本版本号）。
// 查不到就返回 null —— 没有把握就不提示"有更新"，宁可不提示也不误导。
async function checkLatest(recipe) {
  const src = latestSourceFor(recipe, process.platform);
  if (!src) return null;
  if (src.type === 'npm') {
    for (const base of ['https://registry.npmmirror.com', 'https://registry.npmjs.org']) {
      try {
        const text = await getNet().fetchText(`${base}/${src.package}/latest`, { timeoutMs: 6000 });
        const v = JSON.parse(text).version;
        if (v) return String(v);
      } catch { /* 镜像连不上就换官方源 */ }
    }
    return null;
  }
  try {
    const text = await getNet().fetchText(src.url, { timeoutMs: 6000 });
    return String(text).trim().split(/\s+/)[0] || null;
  } catch { return null; }
}

// 拉远程配方目录：成功则整体替换内置目录并通知界面重渲染；失败静默回退内置（网络差不能让软件打不开）
async function refreshFromRemoteCatalog() {
  if (!REMOTE_CATALOG_URL) return;
  try {
    const text = await getNet().fetchText(REMOTE_CATALOG_URL, { timeoutMs: 8000 });
    const parsed = parseRemoteCatalog(text);
    if (!parsed) throw new Error('远程目录格式不合法，已忽略');
    recipes = [...parsed.recipes, ...parsed.apps];
    if (win && !win.isDestroyed()) {
      win.webContents.send('agents:catalog-replaced', recipes.map(publicRecipe));
      detectAll();
    }
  } catch { /* 静默：内置目录继续可用 */ }
}

async function detectAll() {
  const allDirs = recipes.flatMap((r) => extraDirsFor(r, process.platform));
  const installed = [];
  for (const r of recipes) {
    if (!states[r.id]) states[r.id] = { status: 'checking', login: 'unknown', update: null };
    if (r.type === 'app') { setState(r.id, { status: 'not_installed' }); continue; } // 导航卡没有安装状态可检测
    try {
      const d = await detector.detectAgent(r, { extraDirs: allDirs });
      if (d.installed) {
        const login = await detector.checkLogin(r, { extraDirs: allDirs });
        setState(r.id, { status: 'ready', version: d.version, login, error: null, update: null });
        installed.push({ r, version: d.version });
      } else {
        setState(r.id, { status: 'not_installed', version: null, login: 'unknown', error: null, update: null });
      }
    } catch (e) {
      setState(r.id, { status: 'not_installed', version: null, login: 'unknown', error: null, update: null });
    }
  }
  // 已安装的并行查最新版（检测不因为查更新变慢：先让卡片显示"已安装"，查到有新版再补一个标记）
  await Promise.all(installed.map(async ({ r, version }) => {
    const latest = await checkLatest(r);
    if (latest && states[r.id] && states[r.id].status === 'ready' && isNewer(version, latest)) setState(r.id, { update: { latest } });
  }));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1140, height: 780, minWidth: 920, minHeight: 620,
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

ipcMain.handle('agents:list', () => recipes.map(publicRecipe));

// 同一时间只允许一个任务：拒绝时告诉用户正在忙什么
function busyInfo() {
  const un = busyId && states[busyId] && states[busyId].status === 'uninstalling';
  return { title: un ? '正在卸载别的' : '正在安装别的', detail: '一次只能进行一个安装或卸载。先等当前这个结束再试。', canRetry: false };
}

ipcMain.handle('agents:install', async (e, id) => {
  const r = recipes.find((x) => x.id === id);
  // 桌面软件导航卡不在管家安装：这是防 API 误用的兜底，界面上根本没有安装按钮
  if (r && r.type === 'app') {
    const info = { title: '这个不用在管家里面装', detail: '桌面软件通过管家装不了：点卡片上的“打开官方下载页”去官网下载就行。', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'install-failed', error: info });
    return { ok: false, reason: 'app-type' };
  }
  // 手快连点两下"立即安装"：第二个请求直接当成功忽略，不能报"正在安装别的"把面板闪成失败
  if (busyId === id) return { ok: true, already: true };
  if (busyId || !r) {
    // 拒绝时也发事件，否则新打开的安装面板会永远空白（用户以为卡死了）
    const err = busyId ? busyInfo() : { title: '没有这个智能体', detail: '', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'install-failed', error: err });
    return { ok: false, reason: 'busy-or-unknown' };
  }
  busyId = id;
  currentAbort = new AbortController();
  const dirs = extraDirsFor(r, process.platform);
  setState(id, { status: 'installing', error: null, update: null });
  const logger = createLogger(app.getPath('userData'), id);
  const log = (l) => logger.log(l); // 注意：logger 是对象，log 才是写日志的函数
  log(`=== 开始安装 ${r.name} (v${app.getVersion()}, ${process.platform}) ===`);
  const send = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, ...ev }); };
  try {
    const res = await runInstall(r, {
      emit: send,
      log: (l) => log(l),
      signal: currentAbort.signal,
      extraDirs: dirs,
      fetchText: (u, o) => getNet().fetchText(u, o),
      download: (u, d, o) => getNet().downloadFile(u, d, o),
      onNotice: (msg) => send({ type: 'notice', message: msg }),
      onDownload: (step, got, total) => send({ type: 'download', got, total }),
      onActivity: (text) => send({ type: 'activity', text }),
    });
    log(`=== 安装成功 ${res.version || ''} ===`);
    let login = 'unknown';
    try { login = await detector.checkLogin(r, { extraDirs: dirs }); } catch { /* 检测不到就当未知 */ }
    setState(id, { status: 'ready', version: res.version, login, error: null, update: null });
  } catch (err) {
    const info = err instanceof InstallError ? err.info : { title: '安装失败', detail: String(err && err.message || err), canRetry: true };
    log(`=== ${info.cancelled ? '已取消' : '安装失败'}：${info.title} ${info.detail || ''} ===`);
    // 取消后重新检测一次真实状态：可能其实已经装上了（比如取消在验证之前）
    let status = 'failed';
    let version = null;
    if (info.cancelled) {
      try { const d = await detector.detectAgent(r, { extraDirs: dirs }); status = d.installed ? 'ready' : 'not_installed'; version = d.version; } catch { status = 'not_installed'; }
    }
    setState(id, { status, version, error: info.cancelled ? null : info, update: null });
    send({ type: info.cancelled ? 'install-cancelled' : 'install-failed', error: info });
  } finally {
    busyId = null;
    currentAbort = null;
  }
  return { ok: true };
});

// 卸载：和安装共用"同一时间只做一个任务"的锁和取消控制器
ipcMain.handle('agents:uninstall', async (e, id) => {
  const r = recipes.find((x) => x.id === id);
  if (r && r.type === 'app') {
    const info = { title: '桌面软件不用管家卸载', detail: '导航卡只是带你去官网，软件本身没经过管家，请用系统“设置 → 应用”或软件自带的卸载程序。', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'uninstall-failed', error: info });
    return { ok: false, reason: 'app-type' };
  }
  if (busyId === id) return { ok: true, already: true };
  if (busyId || !r) {
    const err = busyId ? busyInfo() : { title: '没有这个智能体', detail: '', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'uninstall-failed', error: err });
    return { ok: false, reason: 'busy-or-unknown' };
  }
  if (!uninstallStepsFor(r, process.platform)) {
    const info = { title: '这个智能体没有自动卸载方法', detail: '请到官网查看手动卸载说明。', canRetry: false };
    if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, type: 'uninstall-failed', error: info });
    return { ok: false, reason: 'no-uninstaller' };
  }
  busyId = id;
  currentAbort = new AbortController();
  const dirs = extraDirsFor(r, process.platform);
  setState(id, { status: 'uninstalling', error: null, update: null });
  const logger = createLogger(app.getPath('userData'), id);
  const log = (l) => logger.log(l);
  log(`=== 开始卸载 ${r.name} (v${app.getVersion()}, ${process.platform}) ===`);
  const send = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('install:progress', { id, ...ev }); };
  try {
    await runUninstall(r, {
      emit: send,
      log: (l) => log(l),
      signal: currentAbort.signal,
      extraDirs: dirs,
    });
    log('=== 卸载成功 ===');
    setState(id, { status: 'not_installed', version: null, login: 'unknown', error: null, update: null });
    send({ type: 'uninstall-success' });
  } catch (err) {
    const info = err instanceof InstallError ? err.info : { title: '卸载失败', detail: String(err && err.message || err), canRetry: true };
    log(`=== ${info.cancelled ? '已取消' : '卸载失败'}：${info.title} ${info.detail || ''} ===`);
    // 不管成功失败都重新检测真实状态：可能已经卸掉了，也可能还在
    let status = 'not_installed', version = null, login = 'unknown';
    try {
      const d = await detector.detectAgent(r, { extraDirs: dirs });
      if (d.installed) {
        status = 'ready'; version = d.version;
        try { login = await detector.checkLogin(r, { extraDirs: dirs }); } catch { /* 检测不到就当未知 */ }
      }
    } catch { /* 保持未安装 */ }
    setState(id, { status, version, login, error: null, update: null });
    send({ type: info.cancelled ? 'uninstall-cancelled' : 'uninstall-failed', error: info });
  } finally {
    busyId = null;
    currentAbort = null;
  }
  return { ok: true };
});

ipcMain.handle('agents:cancel', () => {
  if (currentAbort) currentAbort.abort();
  return { ok: !!currentAbort };
});

ipcMain.handle('agents:refresh', async () => {
  if (busyId) return { ok: false, reason: '安装中，装完再刷新' };
  await detectAll();
  return { ok: true };
});

// 打开使用 / 登录：都在"AI练习场"文件夹里开终端
function openFor(id, command) {
  const r = recipes.find((x) => x.id === id);
  if (!r || !command) return { ok: false };
  let dir;
  try { dir = ensureWorkspace(app.getPath('documents')); }
  catch { dir = path.join(os.homedir(), 'AI练习场'); try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 实在建不了就在主目录打开 */ dir = os.homedir(); } }
  openTerminal(process.platform, command, { cwd: dir, extraDirs: extraDirsFor(r, process.platform) });
  return { ok: true };
}

ipcMain.handle('agents:launch', (e, id) => {
  const r = recipes.find((x) => x.id === id);
  return openFor(id, r ? launchCommand(r) : null);
});
ipcMain.handle('agents:login', (e, id) => {
  const r = recipes.find((x) => x.id === id);
  return openFor(id, r && r.postInstall ? r.postInstall.command : null);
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

ipcMain.handle('app:env', () => ({ platform: process.platform, appVersion: app.getVersion(), websiteUrl: WEBSITE_URL }));

// 公告/推广位 + 自更新检查：启动时拉一次，任何一项失败都静默返回 null（不能影响软件使用）。
// 公告带 imageUrl 时把图片拉回来转 base64（渲染进程 CSP 不允许远程图），拉不到就降级为纯文字
ipcMain.handle('app:remote-info', async () => {
  const fetchImage = async (url) => {
    try {
      const r = await net.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 3 * 1024 * 1024) return null;
      const ct = (r.headers.get('content-type') || 'image/png').split(';')[0].trim();
      return `data:${ct};base64,${buf.toString('base64')}`;
    } catch { return null; }
  };
  const fetchNotice = async (url) => {
    if (!url) return null;
    try {
      const n = parseNotice(await getNet().fetchText(url, { timeoutMs: 5000 }));
      if (!n) return null;
      if (n.imageUrl) n.image = await fetchImage(n.imageUrl);
      return n;
    } catch { return null; }
  };
  const fetchUpdate = async (url) => {
    if (!url) return null;
    try { return parseAppUpdate(await getNet().fetchText(url, { timeoutMs: 5000 }), app.getVersion()); }
    catch { return null; }
  };
  const [notice, update] = await Promise.all([fetchNotice(REMOTE_NOTICE_URL), fetchUpdate(REMOTE_UPDATE_URL)]);
  return { notice, update, websiteUrl: WEBSITE_URL || null };
});

// 匿名统计 ping：只有接收端存在且用户开启时才会被调用；fire-and-forget，失败无所谓
ipcMain.handle('app:stats-ping', async () => {
  if (!STATS_URL) return { ok: false, reason: 'disabled' };
  try {
    await getNet().fetchText(`${STATS_URL}?v=${encodeURIComponent(app.getVersion())}&p=${process.platform}`, { timeoutMs: 4000 });
    return { ok: true };
  } catch { return { ok: false, reason: 'unreachable' }; }
});

// "关于"弹窗数据：版本号 + 公众号二维码（图片转 base64 内嵌，绕过渲染进程 CSP 的远程图限制）。
// 二维码没上传/拉取失败 → qrDataUrl 为 null，界面显示占位提示
ipcMain.handle('app:about', async () => {
  let qrDataUrl = null;
  try {
    const r = await net.fetch(ABOUT_QR_URL, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 100 && buf.length < 2 * 1024 * 1024) qrDataUrl = `data:image/png;base64,${buf.toString('base64')}`;
    }
  } catch { /* 二维码还没上传，正常情况 */ }
  return { version: app.getVersion(), qrDataUrl, qrUrl: ABOUT_QR_URL };
});

// 只允许复制纯文本，且限长：渲染进程只能把"体检结果"这类文本放进剪贴板
ipcMain.handle('app:copy', (e, text) => {
  if (typeof text !== 'string' || text.length > 20000) return { ok: false };
  clipboard.writeText(text);
  return { ok: true };
});

ipcMain.handle('app:diagnose', async () => {
  const meta = { platform: process.platform === 'darwin' ? 'macOS' : 'Windows', appVersion: app.getVersion(), time: new Date().toLocaleString('zh-CN') };
  try {
    const checks = await runDiagnostics({ probe: (u, t) => getNet().probeUrl(u, t) });
    return { ok: true, checks, text: formatDiagnostics(checks, meta), meta };
  } catch (e) {
    return { ok: false, checks: [], text: `体检没跑完：${e && e.message}`, meta };
  }
});

app.whenReady().then(() => {
  createWindow();
  detectAll();
  refreshFromRemoteCatalog();
});
// 关窗口时如果还在安装，杀掉整棵进程树，不留孤儿 npm
app.on('before-quit', () => { if (currentAbort) currentAbort.abort(); });
app.on('window-all-closed', () => app.quit());
