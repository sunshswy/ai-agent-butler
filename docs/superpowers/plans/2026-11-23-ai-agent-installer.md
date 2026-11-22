# AI智能体管家 MVP 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** Electron 桌面应用，小白点按钮完成 5 个命令行 AI 智能体的环境检测、依赖安装、安装、登录引导（Win/Mac）。

**架构：** 主进程安装引擎按 JSON 配方执行 4 种白名单步骤（npm-global / download-install / script-run / command），IPC 推进度；渲染进程纯展示。加智能体只加配方。

**技术栈：** Electron + 原生 HTML/CSS/JS + node:test（零运行时依赖）+ electron-builder。

---

## 文件结构

| 文件 | 职责 |
|---|---|
| `package.json` | 依赖、脚本、electron-builder 配置 |
| `.gitignore` | node_modules / release / 日志 |
| `src/main/index.js` | 主进程入口：窗口、IPC、任务调度（单安装任务） |
| `src/main/preload.js` | contextBridge 白名单 API |
| `src/main/engine/recipes.js` | 加载+校验配方（schema 白名单校验） |
| `src/main/engine/runner.js` | spawn 封装：输出捕获、超时、已知目录增强 PATH |
| `src/main/engine/detector.js` | 检测 node/npm/智能体（verify 命令 + 版本解析） |
| `src/main/engine/errors.js` | 报错→人话翻译映射表 |
| `src/main/engine/node-installer.js` | 从 nodejs.org dist index 选最新 LTS 构建安装步骤（含 SHASUMS256 校验） |
| `src/main/engine/executor.js` | 步骤执行器：npm 镜像回退、下载校验、进度事件、可注入依赖 |
| `src/main/engine/logger.js` | 落盘日志 userData/logs |
| `src/main/engine/terminal.js` | 完成后拉起终端执行登录命令 |
| `src/recipes/*.json` | 5 个配方 |
| `src/renderer/index.html / app.js / style.css` | 3 屏 UI |
| `tests/*.test.js` | node:test 单元测试 |
| `.github/workflows/build-mac.yml` | GitHub Actions 出 mac dmg |

依赖注入约定：`executor.runInstall(recipe, ctx)` 的 ctx 可注入 `run/download/fetchJson/platform/log`，测试用 mock，生产用默认实现。所有模块 CommonJS。

---

### 任务 1：项目骨架

**文件：** 创建 `package.json`、`.gitignore`

- [ ] `package.json`：

```json
{
  "name": "ai-agent-butler",
  "productName": "AI智能体管家",
  "version": "0.1.0",
  "description": "AI 小白的一键智能体安装器",
  "main": "src/main/index.js",
  "scripts": {
    "start": "electron .",
    "test": "node --test tests/",
    "dist:win": "electron-builder --win portable nsis",
    "dist:mac": "electron-builder --mac dmg"
  },
  "devDependencies": {
    "electron": "^33.2.0",
    "electron-builder": "^25.1.8"
  },
  "build": {
    "appId": "com.sun4h.ai-agent-butler",
    "productName": "AI智能体管家",
    "directories": { "output": "release" },
    "files": ["src/**/*", "package.json"],
    "win": { "target": ["portable", "nsis"] },
    "mac": { "target": ["dmg"], "category": "public.app-category.developer-tools" }
  }
}
```

- [ ] `.gitignore`：`node_modules/` `release/` `logs/` `*.log`
- [ ] `npm install`（electron 下载慢时设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`）
- [ ] Commit `chore: 项目骨架`

### 任务 2：errors.js（先写，被所有人依赖）

**文件：** 创建 `src/main/engine/errors.js`；测试 `tests/errors.test.js`

- [ ] 失败测试：网络超时/权限/取消/命令不存在/默认，各返回 `{title, detail, canRetry}`，中文人话
- [ ] 实现：

```js
// 报错 → 人话。pattern 顺序即优先级，先中先得。
const RULES = [
  { re: /ENOENT|not found|无法将.*项.*识别/i, title: '没找到需要的程序', detail: '依赖可能没装上，点"重试"我会重新检测环境。', canRetry: true },
  { re: /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network/i, title: '网络连不上', detail: '可能是网络不稳定或被墙。检查网络后点"重试"。', canRetry: true },
  { re: /EACCES|EPERM|权限|Access is denied/i, title: '权限不够', detail: '需要管理员权限。重试时请在弹出的窗口点"是"。', canRetry: true },
  { re: /1602|canceled|cancelled|用户取消/i, title: '你取消了安装', detail: '刚才那个弹窗点"否"就装不了。点"重试"再来一次，这次点"是"。', canRetry: true },
  { re: /E404|404 Not Found|not in registry/i, title: '没找到这个安装包', detail: '可能是软件源问题，点"重试"换一个源试试。', canRetry: true },
];
function translate({ code, stderr = '', stdout = '', kind = '' }) {
  if (code === 3010) return null; // msi 要求重启 = 成功
  const text = `${stderr}\n${stdout}\nexit:${code}`;
  for (const r of RULES) if (r.re.test(text)) return { title: r.title, detail: r.detail, canRetry: r.canRetry, code };
  return { title: '安装出了点问题', detail: `命令退出码 ${code}。点"重试"再试一次，还不行就点"查看日志"发给别人帮忙看。`, canRetry: true, code };
}
module.exports = { translate, RULES };
```

- [ ] 测试过 → Commit `feat: 错误人话翻译`

### 任务 3：runner.js（spawn 封装）

**文件：** 创建 `src/main/engine/runner.js`；测试 `tests/runner.test.js`

- [ ] 失败测试：真实跑 `node -e "console.log('ok')"` 返回 code 0 stdout 含 ok；超时参数生效（跑 `node -e "setTimeout(()=>{},5000)"` timeout=200ms → timedOut=true）；PATH 增强后能找到已知目录里的命令（注入 fakeKnownDirs）
- [ ] 实现：

```js
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

function knownDirs(platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return ['C:\\Program Files\\nodejs', path.join(home, 'AppData', 'Roaming', 'npm')];
  return ['/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.local/bin'), path.join(home, '.npm-global/bin')];
}
// PATH 增强解决"刚装完 Node 本进程看不到"的问题
function buildEnv(platform = process.platform) {
  const env = { ...process.env };
  const cur = (platform === 'win32' && !env.PATH) ? 'C:\\Windows\\System32' : (env.PATH || '/usr/bin:/bin');
  const sep = platform === 'win32' ? ';' : ':';
  env.PATH = [cur, ...knownDirs(platform)].join(sep);
  return env;
}
function runCommand(command, args = [], { timeoutMs = 600000, cwd, onOutput, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env: env || buildEnv(), cwd, windowsHide: true });
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => { if (!done) { child.kill(); resolve({ code: null, stdout, stderr, timedOut: true }); done = true; } }, timeoutMs);
    child.stdout.on('data', d => { stdout += d; onOutput && onOutput('out', d.toString()); });
    child.stderr.on('data', d => { stderr += d; onOutput && onOutput('err', d.toString()); });
    child.on('error', err => { clearTimeout(timer); if (!done) { resolve({ code: null, stdout, stderr: stderr + err.message, timedOut: false, spawnError: err.code }); done = true; } });
    child.on('close', code => { clearTimeout(timer); if (!done) { resolve({ code, stdout, stderr, timedOut: false }); done = true; } });
  });
}
module.exports = { runCommand, buildEnv, knownDirs };
```

- [ ] 测试过 → Commit `feat: 命令执行封装`

### 任务 4：recipes.js（加载与校验）

**文件：** 创建 `src/main/engine/recipes.js`；测试 `tests/recipes.test.js`

- [ ] 失败测试：合法配方通过；缺字段/未知 kind/非 https URL 抛中文错误；`loadRecipes(dir)` 能读到 5 个配方
- [ ] 实现：

```js
const fs = require('fs'), path = require('path');
const STEP_KINDS = ['npm-global', 'download-install', 'script-run', 'command'];
function validateRecipe(r) {
  const errs = [];
  const need = (v, name) => { if (!v) errs.push(`缺少 ${name}`); };
  need(r.id && /^[a-z0-9-]+$/.test(r.id), '合法的 id');
  need(r.name, 'name'); need(r.tagline, 'tagline');
  need(['入门', '进阶'].includes(r.difficulty), 'difficulty（入门|进阶）');
  need(Array.isArray(r.deps), 'deps 数组');
  for (const plat of ['win', 'mac']) {
    const steps = r.install && r.install[plat];
    if (!Array.isArray(steps) || !steps.length) { errs.push(`install.${plat} 缺步骤`); continue; }
    steps.forEach((s, i) => {
      if (!STEP_KINDS.includes(s.kind)) errs.push(`install.${plat}[${i}].kind 不合法: ${s.kind}`);
      if ((s.kind === 'script-run' || s.kind === 'command') && !s.command) errs.push(`install.${plat}[${i}] 缺 command`);
      if (s.kind === 'npm-global' && !s.package) errs.push(`install.${plat}[${i}] 缺 package`);
      if (s.kind === 'download-install' && !(s.url && s.fileName)) errs.push(`install.${plat}[${i}] 缺 url/fileName`);
      for (const u of [s.url, s.checksumUrl, s.scriptUrl]) if (u && !u.startsWith('https://')) errs.push(`install.${plat}[${i}] URL 必须 https`);
    });
  }
  need(r.verify && r.verify.command, 'verify.command');
  if (r.postInstall) need(r.postInstall.command && r.postInstall.guide, 'postInstall.command/guide');
  return errs;
}
function loadRecipes(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const errs = validateRecipe(r);
    if (errs.length) throw new Error(`配方 ${f} 不合法：${errs.join('；')}`);
    out.push(r);
  }
  if (!out.length) throw new Error('没有任何配方');
  return out;
}
module.exports = { validateRecipe, loadRecipes, STEP_KINDS };
```

- [ ] 测试过 → Commit `feat: 配方加载与白名单校验`

### 任务 5：detector.js

**文件：** 创建 `src/main/engine/detector.js`；测试 `tests/detector.test.js`

- [ ] 失败测试：parseVersion('v22.14.0')→{major:22}；major<minVersion 判不满足；注入 fakeRun（返回 exit 0 + 版本文本）→ detectAgent 返回 {installed:true, version}
- [ ] 实现：

```js
const { runCommand } = require('./runner');
function parseVersion(text) { const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(text || ''); return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null; }
function splitCommand(cmd) { const [c, ...args] = cmd.split(/\s+/); return { command: c, args }; }
async function detectNode({ run = runCommand, platform = process.platform } = {}) {
  const r = await run('node', ['-v'], { platform });
  const v = parseVersion(r.stdout);
  return v ? { found: true, version: r.stdout.trim(), major: v.major } : { found: false };
}
async function depSatisfied(dep, ctx) {
  if (dep.type !== 'node') return { ok: true };
  const n = await detectNode(ctx);
  return { ok: n.found && n.major >= (dep.minVersion || 18), node: n, need: dep.minVersion };
}
async function detectAgent(recipe, { run = runCommand, platform = process.platform } = {}) {
  const { command, args } = splitCommand(recipe.verify.command);
  const r = await run(command, args, { platform, timeoutMs: 30000 });
  return { installed: r.code === (recipe.verify.expectExit ?? 0), version: (r.stdout || '').trim().split('\n')[0] || null };
}
module.exports = { parseVersion, splitCommand, detectNode, depSatisfied, detectAgent };
```

- [ ] 测试过 → Commit `feat: 环境与智能体检测`

### 任务 6：node-installer.js

**文件：** 创建 `src/main/engine/node-installer.js`；测试 `tests/node-installer.test.js`

- [ ] 失败测试：注入 fake dist index（v24.1.0 lts、v23 假、v22.2.0 lts）→ majorLine=24 选中 v24.1.0；win 生成 download-install 步骤（url/node-v24.1.0-x64.msi/checksumUrl）；mac 同理 pkg
- [ ] 实现：

```js
const LATEST_LINE = 24; // 2026-10 起的 LTS 线；失败自动回退 22
async function pickNodeVersion({ fetchJson, line = LATEST_LINE } = {}) {
  fetchJson = fetchJson || ((u) => fetch(u).then(r => r.json()));
  let list = await fetchJson('https://nodejs.org/dist/index.json');
  let pick = list.find(v => v.lts && v.version.startsWith(`v${line}.`));
  if (!pick) pick = list.find(v => v.lts && v.version.startsWith('v22.'));
  if (!pick) throw new Error('nodejs.org 上没找到可用的 LTS 版本');
  return pick.version; // 如 v24.1.0
}
async function buildNodeSteps(platform, ctx = {}) {
  const ver = await pickNodeVersion(ctx);
  const base = `https://nodejs.org/dist/${ver}`;
  const fileName = platform === 'win32' ? `node-${ver}-x64.msi` : `node-${ver}.pkg`;
  return [{
    kind: 'download-install',
    label: `下载并安装 Node.js ${ver.replace('v', '')}（会弹一次授权窗口，请点"是"）`,
    url: `${base}/${fileName}`, fileName,
    checksumUrl: `${base}/SHASUMS256.txt`,
    installer: platform === 'win32' ? 'msi' : 'pkg',
    postHint: platform === 'win32' ? null : '请在弹出的安装窗口里点 继续 → 安装 → 完成',
  }];
}
module.exports = { pickNodeVersion, buildNodeSteps, LATEST_LINE };
```

- [ ] 测试过 → Commit `feat: Node LTS 自动安装步骤构建`

### 任务 7：executor.js（核心）

**文件：** 创建 `src/main/engine/executor.js`；测试 `tests/executor.test.js`

- [ ] 失败测试（全部注入 mock run/download/fetchJson）：
  1. 顺序执行 win 步骤，emit 的事件序列为 step-start/step-done 成对、stepIndex 递增
  2. npm-global 第一次 ECONNRESET 失败 → 自动换官方源重试成功（镜像回退）
  3. 步骤失败 → 抛 InstallError，带 errors.translate 的人话，事件含 step-failed
  4. download-install：校验 hash 不匹配 → 报"下载文件损坏"
  5. verify 通过 → 事件 install-success；deps 里 node 不满足 → 自动插入 node-install 步骤
- [ ] 实现（完整）：

```js
const { runCommand, buildEnv } = require('./runner');
const errors = require('./errors');
const nodeInstaller = require('./node-installer');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), https = require('https');

const NPMMIRROR = 'https://registry.npmmirror.com';
function httpsGet(url) { // 小工具：下载到内存（SHASUMS）或流式落盘（安装包）
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(httpsGet(res.headers.location));
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}: ${url}`));
      resolve(res);
    }).on('error', reject);
  });
}
async function downloadFile(url, dest, { onProgress } = {}) {
  const res = await httpsGet(url);
  const total = +res.headers['content-length'] || 0; let got = 0;
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    res.on('data', c => { got += c.length; onProgress && onProgress(got, total); });
    res.pipe(out); out.on('finish', () => out.close(resolve)); out.on('error', reject); res.on('error', reject);
  });
}
async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
class InstallError extends Error { constructor(info, step) { super(info.detail); this.info = info; this.step = step; } }

async function runStep(step, ctx) {
  const { run = runCommand, download = downloadFile, log = () => {}, platform = process.platform, tmpDir = os.tmpdir() } = ctx;
  const emitOut = (t, s) => log(`  ${s}`);
  if (step.kind === 'npm-global') {
    let r = await run('npm', ['install', '-g', step.package, '--registry', NPMMIRROR], { timeoutMs: 900000, onOutput: emitOut });
    if (r.code !== 0 && /ETIMEDOUT|ECONNRESET|ENOTFOUND|network/i.test(r.stderr + r.stdout)) {
      log('镜像失败，回退官方源重试');
      r = await run('npm', ['install', '-g', step.package], { timeoutMs: 900000, onOutput: emitOut });
    }
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'npm' }), step);
    return;
  }
  if (step.kind === 'script-run') {
    const args = ctx.platform === 'win32'
      ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', step.command]
      : ['-c', step.command];
    const exe = ctx.platform === 'win32' ? 'powershell.exe' : 'bash';
    const r = await run(exe, args, { timeoutMs: 900000, onOutput: emitOut });
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'script' }), step);
    return;
  }
  if (step.kind === 'download-install') {
    const dest = path.join(tmpDir, `butler-${step.fileName}`);
    log(`下载 ${step.url}`);
    await download(step.url, dest, { onProgress: (got, total) => ctx.onDownload && ctx.onDownload(step, got, total) });
    if (step.checksumUrl) {
      const res = await httpsGet(step.checksumUrl);
      const text = await new Promise((ok, no) => { let s = ''; res.on('data', d => s += d); res.on('end', () => ok(s)); res.on('error', no); });
      const line = text.split('\n').find(l => l.trimEnd().endsWith(step.fileName));
      const expect = line && line.trim().split(/\s+/)[0];
      const got = await sha256File(dest);
      if (!expect || expect !== got) throw new InstallError({ title: '下载文件校验失败', detail: '下载的安装包不完整或不安全，点"重试"重新下载。', canRetry: true }, step);
    }
    if (step.installer === 'msi') {
      const r = await run('msiexec', ['/i', dest, '/qn', '/norestart'], { timeoutMs: 900000 });
      if (r.code !== 0 && r.code !== 3010) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, kind: 'msi' }), step);
    } else if (step.installer === 'pkg') {
      await run('open', [dest], {});
      if (step.postHint) ctx.onNotice && ctx.onNotice(step.postHint);
    }
    return;
  }
  if (step.kind === 'command') {
    const [c, ...args] = step.command.split(/\s+/);
    const r = await run(c, args, { timeoutMs: 120000, onOutput: emitOut });
    if (r.code !== 0) throw new InstallError(errors.translate({ code: r.code, stderr: r.stderr, stdout: r.stdout, kind: 'cmd' }), step);
    return;
  }
  throw new InstallError({ title: '内部错误', detail: `未知步骤类型 ${step.kind}`, canRetry: false }, step);
}

async function runInstall(recipe, ctx = {}) {
  const { platform = process.platform, emit = () => {}, detector = require('./detector'), log = () => {} } = ctx;
  const steps = [];
  for (const dep of recipe.deps) {
    const st = await detector.depSatisfied(dep, ctx);
    if (!st.ok) {
      if (dep.type === 'node') steps.push(...await nodeInstaller.buildNodeSteps(platform, ctx));
      else throw new InstallError({ title: '依赖不支持', detail: `未知依赖 ${dep.type}`, canRetry: false }, null);
    } else log(`依赖 ${dep.type}${st.node ? ' ' + st.node.version : ''} 已满足`);
  }
  const platSteps = recipe.install[platform === 'darwin' ? 'mac' : 'win'];
  steps.push(...platSteps);
  const total = steps.length;
  for (let i = ctx.startIndex || 0; i < total; i++) {
    const s = steps[i];
    emit({ type: 'step-start', index: i, total, label: s.label || s.kind });
    try { await runStep(s, ctx); emit({ type: 'step-done', index: i, label: s.label || s.kind }); }
    catch (e) {
      if (e instanceof InstallError) { emit({ type: 'step-failed', index: i, label: s.label || s.kind, error: e.info }); throw e; }
      emit({ type: 'step-failed', index: i, label: s.label || s.kind, error: errors.translate({ code: null, stderr: String(e) }) });
      throw e;
    }
  }
  const { command, args } = detector.splitCommand(recipe.verify.command);
  emit({ type: 'verify' });
  const r = await run(command, args, { timeoutMs: 60000 });
  const ok = r.code === (recipe.verify.expectExit ?? 0);
  emit({ type: 'install-success', version: (r.stdout || '').trim().split('\n')[0] || null });
  return { ok, version: ok ? (r.stdout || '').trim().split('\n')[0] : null };
}
module.exports = { runInstall, runStep, InstallError, downloadFile, sha256File, NPMMIRROR };
```

- [ ] 测试过 → Commit `feat: 安装步骤执行器（含镜像回退/下载校验/Node 自动装）`

### 任务 8：logger.js + terminal.js

**文件：** 创建 `src/main/engine/logger.js`、`src/main/engine/terminal.js`；测试并入 executor 测试文件（terminal 的命令构造纯函数直接测）

- [ ] logger：`createLogger(dir, agentId)` 返回 {log(line), file}；文件 `agentId-YYYYMMDD-HHmmss.log`；自动建目录
- [ ] terminal：

```js
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
function buildOpenArgs(platform, command, tmpDir = os.tmpdir()) {
  if (platform === 'win32') return { exe: 'cmd.exe', args: ['/c', 'start', 'cmd', '/k', command] };
  const file = path.join(tmpDir, `butler-open-${Date.now()}.command`);
  fs.writeFileSync(file, `#!/bin/zsh\n${command}\nexec $SHELL\n`, { mode: 0o755 });
  return { exe: 'open', args: [file] };
}
function openTerminal(platform, command) { const { exe, args } = buildOpenArgs(platform, command); spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(); }
module.exports = { buildOpenArgs, openTerminal };
```

- [ ] 测试过（win 分支断言 args 含 start/cmd /k）→ Commit `feat: 日志落盘与拉起终端`

### 任务 9：5 个配方 JSON

**文件：** 创建 `src/recipes/{claude-code,gemini-cli,qwen-code,codex-cli,openclaw}.json`；`tests/recipes.test.js` 已覆盖校验

- [ ] claude-code（原生安装器，无需 Node）：

```json
{
  "id": "claude-code", "name": "Claude Code", "icon": "🤖", "difficulty": "进阶",
  "tagline": "Anthropic 官方编程智能体，直接在你电脑上写代码干活",
  "homepage": "https://claude.com/product/claude-code",
  "sourceDocs": "https://docs.claude.com/en/docs/claude-code/setup",
  "deps": [],
  "install": {
    "win": [{ "kind": "script-run", "label": "下载官方安装器并安装（约1-2分钟）", "command": "irm https://claude.ai/install.ps1 | iex" }],
    "mac": [{ "kind": "script-run", "label": "下载官方安装器并安装（约1-2分钟）", "command": "curl -fsSL https://claude.ai/install.sh | bash" }]
  },
  "verify": { "command": "claude --version", "expectExit": 0 },
  "postInstall": { "kind": "terminal-login", "command": "claude", "guide": "弹出终端后按提示用浏览器登录你的 Claude 账号，登录完就能用了" }
}
```

- [ ] gemini-cli：

```json
{
  "id": "gemini-cli", "name": "Gemini CLI", "icon": "✨", "difficulty": "入门",
  "tagline": "Google 出品，有免费额度，最适合入门的编程智能体",
  "homepage": "https://github.com/google-gemini/gemini-cli",
  "sourceDocs": "https://www.npmjs.com/package/@google/gemini-cli",
  "deps": [{ "type": "node", "minVersion": 20 }],
  "install": {
    "win": [{ "kind": "npm-global", "label": "安装 Gemini CLI（走国内镜像，约2-5分钟）", "package": "@google/gemini-cli" }],
    "mac": [{ "kind": "npm-global", "label": "安装 Gemini CLI（约2-5分钟）", "package": "@google/gemini-cli" }]
  },
  "verify": { "command": "gemini --version", "expectExit": 0 },
  "postInstall": { "kind": "terminal-login", "command": "gemini", "guide": "弹出终端后用 Google 账号登录（需要能访问 Google），登录完就能用了" }
}
```

- [ ] qwen-code（package `@qwen-code/qwen-code`，verify `qwen --version`，deps node≥18，postInstall 命令 `qwen`，tagline "阿里通义出品，国内直连不用翻墙"）
- [ ] codex-cli（package `@openai/codex`，deps node≥18，verify `codex --version`，postInstall `codex login`，guide 提示需 ChatGPT 账号 + 国际网络，difficulty 进阶）
- [ ] openclaw（deps node minVersion 24，install npm-global `openclaw`，verify `openclaw --version`，postInstall `openclaw onboard`，tagline "24小时个人 AI 助理，接微信/TG 当你的员工"，difficulty 进阶，sourceDocs https://docs.openclaw.ai/install）
- [ ] 运行 `npm test` 全绿 → Commit `feat: 5 个智能体安装配方`

### 任务 10：main/index.js + preload.js

**文件：** 创建 `src/main/index.js`、`src/main/preload.js`

- [ ] 实现：

```js
// src/main/index.js
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { loadRecipes } = require('./engine/recipes');
const { runInstall, InstallError } = require('./engine/executor');
const detector = require('./engine/detector');
const { createLogger } = require('./engine/logger');
const { openTerminal } = require('./engine/terminal');

let win; const recipes = loadRecipes(path.join(__dirname, '..', 'recipes'));
const states = {}; // id -> {status:'checking'|'not_installed'|'installing'|'failed'|'needs_config'|'ready', version}
let busy = null;   // 单任务：正在装的 id

function setState(id, patch) { Object.assign(states[id], patch); win && win.webContents.send('agents:state', { id, ...states[id] }); }
async function detectAll() {
  for (const r of recipes) {
    if (!states[r.id]) states[r.id] = { status: 'checking' };
    const d = await detector.detectAgent(r);
    setState(r.id, { status: d.installed ? (r.postInstall ? 'needs_config' : 'ready') : 'not_installed', version: d.version });
  }
}
function createWindow() {
  win = new BrowserWindow({ width: 1060, height: 720, title: 'AI智能体管家', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}
ipcMain.handle('agents:list', () => recipes.map(r => ({ id: r.id, name: r.name, icon: r.icon, tagline: r.tagline, difficulty: r.difficulty, homepage: r.homepage, postInstall: !!r.postInstall, ...states[r.id] })));
ipcMain.handle('agents:install', async (e, id) => {
  if (busy) return { ok: false, reason: '一次只能装一个，等当前装完' };
  const r = recipes.find(x => x.id === id); if (!r) return { ok: false, reason: '没有这个智能体' };
  busy = id; setState(id, { status: 'installing' });
  const log = createLogger(app.getPath('userData'), id); log(`=== 开始安装 ${r.name} ===`);
  const send = (ev) => win && win.webContents.send('install:progress', { id, ...ev });
  try {
    await runInstall(r, { emit: send, log: (l) => log(l), onNotice: (msg) => send({ type: 'notice', message: msg }), onDownload: (step, got, total) => send({ type: 'download', got, total }) });
    setState(id, { status: r.postInstall ? 'needs_config' : 'ready', error: null });
  } catch (err) {
    const info = err instanceof InstallError ? err.info : { title: '安装失败', detail: String(err), canRetry: true };
    setState(id, { status: 'failed', error: info }); send({ type: 'install-failed', error: info });
  } finally { busy = null; }
  return { ok: true };
});
ipcMain.handle('agents:post-install', (e, id) => { const r = recipes.find(x => x.id === id); if (r && r.postInstall) { openTerminal(process.platform, r.postInstall.command); setState(id, { status: 'ready' }); } return { ok: true }; });
ipcMain.handle('agents:open-log', (e, id) => { const f = createLogger.lastFile(id); if (f) shell.showItemInFolder(f); return { ok: !!f }; });
ipcMain.handle('app:open-external', (e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { ok: true }; });
ipcMain.handle('app:env', () => ({ platform: process.platform, appVersion: app.getVersion() }));
app.whenReady().then(() => { createWindow(); detectAll(); });
app.on('window-all-closed', () => app.quit());
```

```js
// src/main/preload.js
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('butler', {
  listAgents: () => ipcRenderer.invoke('agents:list'),
  installAgent: (id) => ipcRenderer.invoke('agents:install', id),
  postInstall: (id) => ipcRenderer.invoke('agents:post-install', id),
  openLog: (id) => ipcRenderer.invoke('agents:open-log', id),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  env: () => ipcRenderer.invoke('app:env'),
  onProgress: (cb) => ipcRenderer.on('install:progress', (e, ev) => cb(ev)),
  onState: (cb) => ipcRenderer.on('agents:state', (e, st) => cb(st)),
});
```

- [ ] 手动 `npm start` 冒烟：窗口出现、5 张卡片、状态徽章正确（本机已装 claude/codex 应显示已就绪/待登录）→ Commit `feat: 主进程 IPC 与窗口`

### 任务 11：renderer（3 屏 UI）

**文件：** 创建 `src/renderer/index.html`、`app.js`、`style.css`

- [ ] UI 文案全部中文、大按钮、状态徽章色：未安装=灰、安装中=蓝转圈、安装失败=红+重试、待登录=橙"去登录"、已就绪=绿"可以用啦"。安装面板：步骤清单打勾 + 下载进度百分比 + 人话错误卡（重试/查看日志）。首次打开顶部固定一条提示条："第一次打开看到蓝色'Windows 已保护你的电脑'？点'更多信息'→'仍要运行'就没事，这是内测版没签名的正常现象。"
- [ ] app.js 核心逻辑：`render()` 全量渲染卡片；`onProgress` 更新当前安装卡展开面板；失败显示 error.title/detail + 重试（重装调用 installAgent）+ 查看日志；`onState` 局部更新徽章。待登录卡片按钮"去登录（第2步）"→ postInstall(id)。
- [ ] 样式要点：CSS 变量配色、卡片 hover 阴影、按钮 44px 高、难度标签（入门=绿/进阶=紫）、`.spinner` 转圈动画
- [ ] `npm start` 冒烟三屏：点 Gemini 安装 → 步骤面板推进 → 完成页"去登录" → 点开终端 → 卡片变绿
- [ ] Commit `feat: 商店式三屏界面`

### 任务 12：真实端到端验证（Windows 本机）

- [ ] 写临时 CLI 测试脚本 `scripts/e2e.js`：不走 GUI，直接调 executor + detector 真实安装一个 npm-global 配方（选 **Qwen Code**，国内直连）：

```js
// scripts/e2e.js — 用完即删
const path = require('path');
const { loadRecipes } = require('../src/main/engine/recipes');
const { runInstall } = require('../src/main/engine/executor');
const detector = require('../src/main/engine/detector');
(async () => {
  const r = loadRecipes(path.join(__dirname, '..', 'src', 'recipes')).find(x => x.id === process.argv[2]);
  const before = await detector.detectAgent(r);
  console.log('安装前：', before);
  await runInstall(r, { emit: e => console.log('事件:', e.type, e.index ?? '', e.label ?? e.message ?? ''), log: console.log });
  const after = await detector.detectAgent(r);
  console.log('安装后：', after);
  if (!after.installed) process.exit(1);
})();
```

- [ ] `node scripts/e2e.js qwen-code` 真装真验；若本机已装 gemini 也跑 `node scripts/e2e.js gemini-cli`（应秒过 verify）
- [ ] 手动测 claude-code 检测（本机应已装）；script-run URL 预检：`curl -sI https://claude.ai/install.ps1 | head -1` 确认 200
- [ ] 全部断言过 → `node scripts/e2e.js` 用完删除 → Commit `test: 端到端真装 Qwen Code 通过`
- [ ] （若 openclaw 未装且体积过大）openclaw 仅验证配方合法 + 检测逻辑，不做真装，如实记录

### 任务 13：GitHub Actions mac 打包

**文件：** 创建 `.github/workflows/build-mac.yml`

- [ ] workflow_dispatch + tag 触发；macos-latest；npm install；`npx electron-builder --mac dmg --publish never`；上传 artifact
- [ ] Commit `ci: mac dmg 自动打包`

### 任务 14：打包发布（内测）

- [ ] `npm run dist:win` 出 `release/AI智能体管家-0.1.0-portable.exe` + nsis 安装包
- [ ] 冒烟：绿色版 exe 直接打开可用（窗口、卡片、检测状态正常）
- [ ] 写 `README.md`：给内测用户的中文说明（怎么打开、SmartScreen 提示怎么办、Mac 怎么绕 Gatekeeper、装完怎么登录）
- [ ] Commit `release: 0.1.0 内测版`

### 任务 15：对抗式审查

- [ ] 调度 review 子代理对抗式审查全部源码（安全/边界/小白可用性），修复确认的问题
- [ ] 全量 `npm test` + 冒烟复跑 → 最终 commit
