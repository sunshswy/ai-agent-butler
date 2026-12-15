// 安装步骤执行器（引擎核心）。
// ctx 全部可注入（run/download/fetchText/sha256/detector/emit/log/signal），生产用默认实现，测试用 mock。
// 步骤白名单：npm-global / download-install / script-run / command / require（安装、卸载共用）
// 以及只有卸载才用的 npm-uninstall / remove-dir。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runCommand, expandHome } = require('./runner');
const errors = require('./errors');
const nodeInstaller = require('./node-installer');
const { npmSupportsAllowScripts } = require('./nodeversion');
const { uninstallStepsFor } = require('./recipes');
const net = require('./net');

const OFFICIAL_REGISTRY = 'https://registry.npmjs.org';
const NPMMIRROR = 'https://registry.npmmirror.com';
const NETWORK_RE = /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network|getaddrinfo/i;
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

class InstallError extends Error {
  constructor(info, step) { super(info.detail || info.title); this.info = info; this.step = step; }
}

function cancelledInfo(action = '安装') {
  return { title: `你取消了${action}`, detail: `${action}已经停下，没有完成。想继续就点"重试"，会从头再来一遍。`, canRetry: true, cancelled: true };
}

// 每条命令跑完都查一次：用户点了取消就不能再往下走
function ensureNotAborted(ctx, step, r) {
  if ((r && r.aborted) || (ctx.signal && ctx.signal.aborted)) throw new InstallError(cancelledInfo(ctx._action || '安装'), step);
}

async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

// 实时动态：把命令输出里最后一行有内容的文本给用户看，让他知道"还在动"。
// 输出可能很密，500ms 内只推一次。
function makeActivity(ctx) {
  let last = 0;
  return (t, s) => {
    if (!ctx.onActivity) return;
    const line = String(s).replace(ANSI_RE, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    if (!line) return;
    const now = Date.now();
    if (now - last < 500) return;
    last = now;
    ctx.onActivity(line.slice(0, 140));
  };
}

async function npmVersion(ctx) {
  if (!ctx.__npmVersion) {
    const r = await (ctx.run || runCommand)('npm', ['-v'], { timeoutMs: 30000, extraDirs: ctx.extraDirs, signal: ctx.signal });
    ctx.__npmVersion = (r.stdout || '').trim();
  }
  return ctx.__npmVersion;
}

async function runNpmGlobal(step, ctx, run, log) {
  const baseArgs = ['install', '-g', step.package];
  const args = [...baseArgs, '--registry', NPMMIRROR];
  // npm 11.16+ 支持 --allow-scripts（npm 12 起默认拦截安装脚本，不带会装出残缺的包）。
  // 这个参数只允许用于全局安装。老版本 npm 不认识，所以先看版本再决定带不带。
  const withAllow = npmSupportsAllowScripts(await npmVersion(ctx));
  if (withAllow) args.push(`--allow-scripts=${step.package}`);

  let r = await run('npm', args, { timeoutMs: 900000, onOutput: makeActivity(ctx), extraDirs: ctx.extraDirs, signal: ctx.signal });
  ensureNotAborted(ctx, step, r);
  // 网络类失败或镜像缺包（404）都回退官方源；源地址写死，避免用户自己的 npm 配置又指回镜像
  const text = r.stderr + r.stdout;
  if (r.code !== 0 && (NETWORK_RE.test(text) || /E404|\b404\b/.test(text))) {
    log('国内镜像失败，回退官方源重试');
    r = await run('npm', [...baseArgs, '--registry', OFFICIAL_REGISTRY, ...(withAllow ? [`--allow-scripts=${step.package}`] : [])], { timeoutMs: 900000, onOutput: makeActivity(ctx), extraDirs: ctx.extraDirs, signal: ctx.signal });
    ensureNotAborted(ctx, step, r);
  }
  // 极少数 npm 版本不认这个参数（报 EALLOWSCRIPTS 或提示 unknown）：去掉它再试一次
  if (r.code !== 0 && /EALLOWSCRIPTS|allow-scripts/i.test(r.stderr)) {
    log('当前 npm 不支持 --allow-scripts，去掉后重试');
    r = await run('npm', [...baseArgs, '--registry', NPMMIRROR], { timeoutMs: 900000, onOutput: makeActivity(ctx), extraDirs: ctx.extraDirs, signal: ctx.signal });
    ensureNotAborted(ctx, step, r);
  }
  if (r.timedOut) throw new InstallError({ title: '安装太慢，超时了', detail: '网络可能很慢。点"重试"再来一次，一般第二次会快一些。', canRetry: true }, step);
  if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'npm', platform: ctx.platform }), step);
}

// 预检：有的官方脚本地址在某些地区会被跳转到一个"该地区不可用"的网页，
// 直接当脚本执行会报一堆看不懂的错。先取回来看一眼是不是脚本。
async function preflightScript(step, ctx, platform) {
  if (!step.preflightUrl) return;
  const fetchText = ctx.fetchText || net.fetchText;
  let text;
  try { text = await fetchText(step.preflightUrl, { timeoutMs: 15000, maxBytes: 64 * 1024 }); }
  catch (e) {
    throw new InstallError(errors.translate({ code: null, stderr: String((e && (e.code || e.message)) || e), platform }), step);
  }
  if (!text.trim() || /^\s*(<!doctype|<html|<\?xml)/i.test(text)) {
    throw new InstallError({
      title: step.blockedTitle || '安装脚本打不开',
      detail: step.blockedDetail || '下载到的不是安装脚本而是一个网页，可能是这个安装地址在你当前的网络无法访问。换个网络后点"重试"。',
      canRetry: true, blocked: true,
    }, step);
  }
}

async function runScript(step, ctx, run) {
  const platform = ctx.platform;
  const isWin = platform === 'win32';
  await preflightScript(step, ctx, platform);
  const onOutput = makeActivity(ctx);
  if (isWin) {
    const common = { timeoutMs: 900000, onOutput, raw: true, signal: ctx.signal };
    let r;
    if (step.elevate) {
      // 整机安装的脚本需要管理员权限。把命令写进临时 ps1 再用 RunAs 拉起，
      // 这样才会弹出系统的授权窗口（直接跑静默安装会被 Windows 拒绝）。
      // Start-Process 拼参数时不会自动加引号，路径里有空格（用户名带空格）就会断开，所以手动加。
      const file = path.join(ctx.tmpDir || os.tmpdir(), `butler-run-${Date.now()}.ps1`);
      fs.writeFileSync(file, `\ufeff${step.command}\n`, 'utf8');
      const ps = `$p = Start-Process powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${file.replace(/'/g, "''")}"' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
      try { r = await run('powershell.exe', ['-NoProfile', '-Command', ps], common); }
      finally { try { fs.unlinkSync(file); } catch { /* 删不掉也不影响结果 */ } }
    } else {
      r = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', step.command], common);
    }
    ensureNotAborted(ctx, step, r);
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'script', platform }), step);
    return;
  }
  const r = await run('bash', ['-c', step.command], { timeoutMs: 900000, onOutput, raw: true, signal: ctx.signal });
  ensureNotAborted(ctx, step, r);
  if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'script', platform }), step);
}

async function runDownloadInstall(step, ctx, run) {
  const platform = ctx.platform;
  const tmpDir = ctx.tmpDir || os.tmpdir();
  const dest = path.join(tmpDir, `butler-${step.fileName}`);
  const log = ctx.log || (() => {});
  log(`下载 ${step.url}`);
  const download = ctx.download || net.downloadFile;
  try {
    await download(step.url, dest, { onProgress: (got, total) => ctx.onDownload && ctx.onDownload(step, got, total), signal: ctx.signal });
  } catch (e) {
    // 下载中途点"取消"：底层抛的是 AbortError，不能当成普通安装失败来翻译
    if ((ctx.signal && ctx.signal.aborted) || (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR'))) throw new InstallError(cancelledInfo(), step);
    throw new InstallError(errors.translate({ code: null, stderr: `${(e && e.code) || ''} ${(e && e.message) || e}`, platform }), step);
  }
  ensureNotAborted(ctx, step);
  if (step.checksumUrl) {
    const fetchText = ctx.fetchText || net.fetchText;
    const sha256 = ctx.sha256 || sha256File;
    const text = await fetchText(step.checksumUrl, { timeoutMs: 30000 });
    // 整行精确匹配文件名，防止 a.msi 误命中 ba.msi
    const esc = String(step.fileName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^([0-9a-fA-F]{64})\\s+\\*?${esc}\\s*$`);
    const line = text.split('\n').find((l) => re.test(l.trim()));
    const expect = line && line.trim().split(/\s+/)[0];
    const got = await sha256(dest);
    if (!expect || expect !== got) {
      throw new InstallError({ title: '下载文件校验失败', detail: '下载的安装包不完整，为了安全我不会安装它。点"重试"重新下载。', canRetry: true }, step);
    }
    log(`校验通过（sha256 前 8 位 ${got.slice(0, 8)}）`);
  }
  const common = { raw: true, signal: ctx.signal };
  if (step.installer === 'msi') {
    // 非提权进程直接 msiexec /qn 无法弹 UAC（会被 Windows Installer 拒绝），
    // 必须经 PowerShell Start-Process -Verb RunAs 拉起，用户才会看到授权弹窗
    const psDest = dest.replace(/'/g, "''");
    const ps = `$p = Start-Process msiexec.exe -ArgumentList '/i','${psDest}','/qn','/norestart' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
    const r = await run('powershell.exe', ['-NoProfile', '-Command', ps], { ...common, timeoutMs: 900000 });
    ensureNotAborted(ctx, step, r);
    if (r.code !== 0 && r.code !== 3010) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, kind: 'msi', platform }), step);
  } else if (step.installer === 'pkg') {
    // macOS 的 open 只负责拉起安装器就返回，必须轮询等待用户走完图形安装
    const opened = await run('open', [dest], { ...common, timeoutMs: 60000 });
    ensureNotAborted(ctx, step, opened);
    if (step.postHint && ctx.onNotice) ctx.onNotice(step.postHint);
    if (step.waitCheck) {
      const parts = String(step.waitCheck).trim().split(/\s+/);
      const deadline = Date.now() + (step.waitCheckMaxMin || 15) * 60000;
      let ok = false;
      while (Date.now() < deadline) {
        if (ctx.signal && ctx.signal.aborted) throw new InstallError(cancelledInfo(), step);
        await new Promise((r2) => setTimeout(r2, 5000));
        const c = await run(parts[0], parts.slice(1), { timeoutMs: 15000, extraDirs: ctx.extraDirs });
        if (c.code === 0) { ok = true; break; }
      }
      if (!ok) {
        throw new InstallError({ title: '还没检测到安装完成', detail: '安装窗口可能还没走完，或者中途取消了。装完后点"重试"继续。', canRetry: true }, step);
      }
    }
  } else {
    throw new InstallError({ title: '内部错误', detail: `未知安装器类型 ${step.installer}`, canRetry: false }, step);
  }
  // 安装包装完就删，别在用户临时目录里留几十 MB 的垃圾；删不掉也不影响安装结果
  try { fs.unlinkSync(dest); } catch { /* 文件被占用或测试里没真下载，都无所谓 */ }
}

async function runNpmUninstall(step, ctx, run, log) {
  const r = await run('npm', ['uninstall', '-g', step.package], { timeoutMs: 300000, onOutput: makeActivity(ctx), extraDirs: ctx.extraDirs, signal: ctx.signal });
  ensureNotAborted(ctx, step, r);
  if (r.timedOut) throw new InstallError({ title: '卸载太慢，超时了', detail: '电脑有点卡或者 npm 没响应。点"重试"再卸一次。', canRetry: true }, step);
  if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'npm', platform: ctx.platform }), step);
  log(`已卸载 npm 包 ${step.package}`);
}

// 删除主目录下的某个子目录（如 Kimi Code 的 ~/.kimi-code）
async function runRemoveDir(step, ctx, log) {
  const home = ctx.home || os.homedir();
  const base = path.resolve(home);
  for (const p of step.paths) {
    const target = path.resolve(expandHome(p, home));
    const rel = path.relative(base, target);
    // 双保险：配置校验已限制为 ~/xxx，这里再拦一次，绝不删主目录本身或主目录以外的东西
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new InstallError({ title: '内部错误', detail: `拒绝删除主目录以外的路径：${p}`, canRetry: false }, step);
    }
    if (fs.existsSync(target)) {
      try { fs.rmSync(target, { recursive: true, force: true }); }
      catch (e) { throw new InstallError(errors.translate({ code: null, stderr: `${(e && e.code) || ''} ${(e && e.message) || e}`, platform: ctx.platform }), step); }
      log(`已删除 ${p}`);
    }
  }
}

async function runStep(step, ctx) {
  const run = ctx.run || runCommand;
  const log = ctx.log || (() => {});
  if (ctx.signal && ctx.signal.aborted) throw new InstallError(cancelledInfo(ctx._action || '安装'), step);

  if (step.kind === 'npm-global') return runNpmGlobal(step, ctx, run, log);
  if (step.kind === 'npm-uninstall') return runNpmUninstall(step, ctx, run, log);
  if (step.kind === 'remove-dir') return runRemoveDir(step, ctx, log);
  if (step.kind === 'script-run') return runScript(step, ctx, run);
  if (step.kind === 'download-install') return runDownloadInstall(step, ctx, run);

  if (step.kind === 'command') {
    const parts = String(step.command).trim().split(/\s+/);
    const r = await run(parts[0], parts.slice(1), { timeoutMs: 120000, onOutput: makeActivity(ctx), extraDirs: ctx.extraDirs, signal: ctx.signal });
    ensureNotAborted(ctx, step, r);
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'cmd', platform: ctx.platform }), step);
    return;
  }

  // 前置检查：有的智能体依赖我们没装的软件（如 Windows 上的 Kimi Code 离不开 Git）。
  // 与其装到一半报一句看不懂的错，不如开头就告诉用户"缺什么、去哪装"。
  if (step.kind === 'require') {
    const parts = String(step.command).trim().split(/\s+/);
    const r = await run(parts[0], parts.slice(1), { timeoutMs: 60000, extraDirs: ctx.extraDirs, signal: ctx.signal });
    ensureNotAborted(ctx, step, r);
    if (r.code !== 0) throw new InstallError({ title: step.failTitle, detail: step.failDetail, canRetry: true, blocked: true }, step);
    return;
  }
  throw new InstallError({ title: '内部错误', detail: `未知步骤类型 ${step.kind}`, canRetry: false }, step);
}

async function runInstall(recipe, ctx = {}) {
  const {
    platform = process.platform, emit = () => {}, log = () => {},
    detector = require('./detector'), run = runCommand,
  } = ctx;
  ctx.platform = platform;

  // 1. 组装步骤：缺依赖自动插入 Node 安装
  const steps = [];
  for (const dep of recipe.deps) {
    const st = await detector.depSatisfied(dep, ctx);
    if (!st.ok) {
      if (dep.type !== 'node') throw new InstallError({ title: '依赖不支持', detail: `配方里的依赖类型无法识别：${dep.type}`, canRetry: false }, null);
      // 查不到 Node 最新版（nodejs.org 连不上等）也要给人话提示
      let nodeSteps;
      try { nodeSteps = await nodeInstaller.buildNodeSteps(platform, ctx, { current: st.node }); }
      catch (e) { throw new InstallError(errors.translate({ code: null, stderr: String((e && (e.code || e.message)) || e), platform }), { kind: 'node' }); }
      steps.push(...nodeSteps);
    } else {
      log(`依赖 ${dep.type}${st.node && st.node.version ? ' ' + st.node.version : ''} 已满足`);
    }
  }
  steps.push(...recipe.install[platform === 'darwin' ? 'mac' : 'win']);

  // 2. 逐步执行（重试 = 整体重跑，安装命令天然幂等）
  const total = steps.length;
  for (let i = 0; i < total; i++) {
    const s = steps[i];
    const label = s.label || s.kind;
    if (s.detail && ctx.onNotice) ctx.onNotice(s.detail);
    emit({ type: 'step-start', index: i, total, label });
    try {
      await runStep(s, ctx);
      emit({ type: 'step-done', index: i, total, label });
    } catch (e) {
      const info = e instanceof InstallError ? e.info : errors.translate({ code: null, stderr: String(e && e.message || e), platform });
      log(`!!! 步骤失败：${info.title}`);
      emit({ type: 'step-failed', index: i, total, label, error: info });
      throw new InstallError(info, s);
    }
  }

  // 3. 装完必须验证，验证不过不算成功。
  // 有的工具 --version 能打印版本号但退出码不是 0（如 iFlow），所以配了 outputPattern 时"输出匹配"也算通过。
  emit({ type: 'verify' });
  const { command, args } = detector.splitCommand(recipe.verify.command);
  const r = await run(command, args, { timeoutMs: 60000, extraDirs: ctx.extraDirs });
  const version = ((r.stdout || '').trim() || (r.stderr || '').trim()).split('\n')[0] || null;
  const exitOk = r.code === (recipe.verify.expectExit ?? 0);
  const outputOk = !!(recipe.verify.outputPattern && new RegExp(recipe.verify.outputPattern).test(`${r.stdout}\n${r.stderr}`));
  if (!(exitOk || outputOk)) {
    const info = {
      title: '装好了但启动验证没通过',
      detail: '安装步骤都完成了，但运行程序验证失败。点"重试"重新检测；反复失败就点"查看日志"。',
      canRetry: true,
    };
    log(`验证失败：${command} 退出码 ${r.code}，stderr=${(r.stderr || '').slice(0, 400)}`);
    emit({ type: 'step-failed', index: total, total, label: '验证安装', error: info });
    throw new InstallError(info, { kind: 'verify' });
  }
  emit({ type: 'install-success', version });
  return { ok: true, version };
}

// 卸载：先确认确实装了 → 逐步执行卸载步骤 → 卸完必须确认程序真的起不来了，否则不算成功
async function runUninstall(recipe, ctx = {}) {
  const {
    platform = process.platform, emit = () => {}, log = () => {},
    detector = require('./detector'), run = runCommand,
  } = ctx;
  ctx.platform = platform;
  ctx._action = '卸载';
  if (ctx.signal && ctx.signal.aborted) throw new InstallError(cancelledInfo('卸载'), null);

  const steps = uninstallStepsFor(recipe, platform);
  if (!steps || !steps.length) {
    throw new InstallError({ title: '这个智能体没有自动卸载方法', detail: '请到它的官网查看手动卸载说明。', canRetry: false }, null);
  }
  const before = await detector.detectAgent(recipe, { run, platform, extraDirs: ctx.extraDirs });
  if (!before.installed) {
    throw new InstallError({ title: `${recipe.name} 现在没有安装`, detail: '不用卸载，直接点"立即安装"就行。', canRetry: false }, null);
  }

  const total = steps.length;
  for (let i = 0; i < total; i++) {
    const s = steps[i];
    const label = s.label || s.kind;
    emit({ type: 'step-start', index: i, total, label });
    try {
      await runStep(s, ctx);
      emit({ type: 'step-done', index: i, total, label });
    } catch (e) {
      const info = e instanceof InstallError ? e.info : errors.translate({ code: null, stderr: String(e && e.message || e), platform });
      log(`!!! 卸载步骤失败：${info.title}`);
      emit({ type: 'step-failed', index: i, total, label, error: info });
      throw new InstallError(info, s);
    }
  }

  emit({ type: 'verify', label: '检查是否卸载干净' });
  const after = await detector.detectAgent(recipe, { run, platform, extraDirs: ctx.extraDirs });
  if (after.installed) {
    const info = { title: '还没卸载干净', detail: '卸载命令跑完了，但程序还能启动。先把正在运行的智能体关掉，再点"重试"；还不行就重启电脑再试。', canRetry: true };
    log('卸载后程序仍然能启动');
    emit({ type: 'step-failed', index: total, total, label: '检查是否卸载干净', error: info });
    throw new InstallError(info, { kind: 'verify' });
  }
  emit({ type: 'uninstall-success' });
  return { ok: true };
}

module.exports = { runInstall, runUninstall, runStep, InstallError, cancelledInfo, NPMMIRROR, OFFICIAL_REGISTRY, sha256File };
