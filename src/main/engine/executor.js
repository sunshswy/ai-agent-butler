// 安装步骤执行器（引擎核心）。
// ctx 全部可注入（run/download/httpText/sha256/detector/emit/log），生产用默认实现，测试用 mock。
// 步骤白名单只有 4 种：npm-global / download-install / script-run / command。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { runCommand } = require('./runner');
const errors = require('./errors');
const nodeInstaller = require('./node-installer');

const NPMMIRROR = 'https://registry.npmmirror.com';
const NETWORK_RE = /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network|getaddrinfo/i;

class InstallError extends Error {
  constructor(info, step) { super(info.detail || info.title); this.info = info; this.step = step; }
}

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(httpsGet(new URL(res.headers.location, url).href));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}: ${url}`)); }
      resolve(res);
    }).on('error', reject);
  });
}

async function downloadFile(url, dest, { onProgress } = {}) {
  const res = await httpsGet(url);
  const total = +res.headers['content-length'] || 0;
  let got = 0;
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    res.on('data', (c) => { got += c.length; if (onProgress) onProgress(got, total); });
    res.on('error', reject);
    out.on('error', reject);
    out.on('finish', () => out.close(() => resolve(dest)));
    res.pipe(out);
  });
}

async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

async function streamText(res) {
  return new Promise((ok, no) => {
    let s = '';
    res.on('data', (d) => { s += d; });
    res.on('end', () => ok(s));
    res.on('error', no);
  });
}

async function runStep(step, ctx) {
  const {
    run = runCommand, download = downloadFile, sha256 = sha256File, httpText,
    log = () => {}, platform = process.platform, tmpDir = os.tmpdir(),
  } = ctx;
  const onOutput = (t, s) => log(`  [${step.kind}] ${s.trim()}`);

  if (step.kind === 'npm-global') {
    let r = await run('npm', ['install', '-g', step.package, '--registry', NPMMIRROR], { timeoutMs: 900000, onOutput });
    // 网络类失败或镜像缺包（404）都回退官方源
    if (r.code !== 0 && (NETWORK_RE.test(r.stderr + r.stdout) || /E404|404/.test(r.stderr + r.stdout))) {
      log('国内镜像失败，回退官方源重试');
      r = await run('npm', ['install', '-g', step.package], { timeoutMs: 900000, onOutput });
    }
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'npm' }), step);
    return;
  }

  if (step.kind === 'script-run') {
    const isWin = platform === 'win32';
    const exe = isWin ? 'powershell.exe' : 'bash';
    const args = isWin ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', step.command] : ['-c', step.command];
    const r = await run(exe, args, { timeoutMs: 900000, onOutput, raw: true });
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'script' }), step);
    return;
  }

  if (step.kind === 'download-install') {
    const dest = path.join(tmpDir, `butler-${step.fileName}`);
    log(`下载 ${step.url}`);
    await download(step.url, dest, { onProgress: (got, total) => ctx.onDownload && ctx.onDownload(step, got, total) });
    if (step.checksumUrl) {
      const text = httpText ? await httpText(step.checksumUrl) : await streamText(await httpsGet(step.checksumUrl));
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
    if (step.installer === 'msi') {
      // 非提权进程直接 msiexec /qn 无法弹 UAC（会被 Windows Installer 拒绝），
      // 必须经 PowerShell Start-Process -Verb RunAs 拉起，用户才会看到授权弹窗
      const psDest = dest.replace(/'/g, "''");
      const ps = `$p = Start-Process msiexec.exe -ArgumentList '/i','${psDest}','/qn','/norestart' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
      const r = await run('powershell.exe', ['-NoProfile', '-Command', ps], { timeoutMs: 900000, raw: true });
      if (r.code !== 0 && r.code !== 3010) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, kind: 'msi' }), step);
    } else if (step.installer === 'pkg') {
      // macOS 的 open 只负责拉起安装器就返回，必须轮询等待用户走完图形安装
      await run('open', [dest], { timeoutMs: 60000, raw: true });
      if (step.postHint && ctx.onNotice) ctx.onNotice(step.postHint);
      if (step.waitCheck) {
        const parts = String(step.waitCheck).trim().split(/\s+/);
        const deadline = Date.now() + (step.waitCheckMaxMin || 15) * 60000;
        let ok = false;
        while (Date.now() < deadline) {
          await new Promise((r2) => setTimeout(r2, 5000));
          const c = await run(parts[0], parts.slice(1), { timeoutMs: 15000 });
          if (c.code === 0) { ok = true; break; }
        }
        if (!ok) {
          throw new InstallError({ title: '还没检测到安装完成', detail: '安装窗口可能还没走完，或者中途取消了。装完后点"重试"继续。', canRetry: true }, step);
        }
      }
    } else {
      throw new InstallError({ title: '内部错误', detail: `未知安装器类型 ${step.installer}`, canRetry: false }, step);
    }
    return;
  }

  if (step.kind === 'command') {
    const parts = String(step.command).trim().split(/\s+/);
    const r = await run(parts[0], parts.slice(1), { timeoutMs: 120000, onOutput });
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'cmd' }), step);
    return;
  }

  throw new InstallError({ title: '内部错误', detail: `未知步骤类型 ${step.kind}`, canRetry: false }, step);
}

async function runInstall(recipe, ctx = {}) {
  const {
    platform = process.platform, emit = () => {}, log = () => {},
    detector = require('./detector'), run = runCommand,
  } = ctx;

  // 1. 组装步骤：缺依赖自动插入 Node 安装
  const steps = [];
  for (const dep of recipe.deps) {
    const st = await detector.depSatisfied(dep, ctx);
    if (!st.ok) {
      if (dep.type === 'node') steps.push(...await nodeInstaller.buildNodeSteps(platform, ctx));
      else throw new InstallError({ title: '依赖不支持', detail: `配方里的依赖类型无法识别：${dep.type}`, canRetry: false }, null);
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
    emit({ type: 'step-start', index: i, total, label });
    try {
      await runStep(s, ctx);
      emit({ type: 'step-done', index: i, total, label });
    } catch (e) {
      const info = e instanceof InstallError ? e.info : errors.translate({ code: null, stderr: String(e && e.message || e) });
      emit({ type: 'step-failed', index: i, total, label, error: info });
      throw new InstallError(info, s);
    }
  }

  // 3. 装完必须验证，验证不过不算成功
  emit({ type: 'verify' });
  const { command, args } = detector.splitCommand(recipe.verify.command);
  const r = await run(command, args, { timeoutMs: 60000 });
  const version = (r.stdout || '').trim().split('\n')[0] || null;
  if (r.code !== (recipe.verify.expectExit ?? 0)) {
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

module.exports = { runInstall, runStep, InstallError, downloadFile, sha256File, NPMMIRROR };
