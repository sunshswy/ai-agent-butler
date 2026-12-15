const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runInstall, runUninstall, runStep, InstallError, NPMMIRROR, OFFICIAL_REGISTRY } = require('../src/main/engine/executor');

const H = 'a'.repeat(64);
const sums = (fileName) => `${H}  ${fileName}\n`;
const tick = () => new Promise((r) => setImmediate(r));
const installing = (calls) => calls.filter((x) => x.c === 'npm' && x.a[0] === 'install');

const fakeDetector = {
  depSatisfied: async () => ({ ok: true, node: { found: true, version: 'v24.19.0' } }),
  splitCommand: (cmd) => { const p = String(cmd).trim().split(/\s+/); return { command: p[0], args: p.slice(1) }; },
};

function baseCtx(over = {}) {
  const calls = [];
  return {
    platform: 'win32', calls,
    run: async (c, a, o) => {
      calls.push({ c, a, o });
      if (c === 'npm' && a[0] === '-v') return { code: 0, stdout: '11.17.0\n', stderr: '' };
      return { code: 0, stdout: 'ok\n', stderr: '' };
    },
    download: async (url, dest) => { calls.push({ download: url, dest }); },
    sha256: async () => H,
    fetchText: async (url) => (String(url).endsWith('SHASUMS256.txt') ? sums('file.msi') : 'irm https://example.com/a.ps1 | iex'),
    detector: fakeDetector, emit: () => {}, log: () => {},
    ...over,
  };
}

const recipeWith = (steps, verify = { command: 'foo --version' }) => ({
  deps: [{ type: 'node' }], install: { win: steps, mac: [] }, verify,
});

// 轮询等待用的是真实的 5 秒 sleep，这里把时钟拨快；guard 是真实计时器，卡住时让测试失败而不是挂死。
// clear 必须用 mock 之前的 clearTimeout，否则测试结束后 guard 还会触发，被当成"测试结束后还有异步活动"
function clockGuard(t) {
  const realClear = clearTimeout;
  let timer;
  const guard = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('测试卡住了：轮询没有推进')), 8000); });
  t.after(() => realClear(timer));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  return guard;
}

test('按顺序执行步骤，最后验证版本号', async () => {
  const events = [];
  const ctx = baseCtx({
    emit: (e) => events.push(e),
    run: async (c, a) => (c === 'foo' && a[0] === '--version' ? { code: 0, stdout: '1.2.3\n', stderr: '' } : { code: 0, stdout: 'ok\n', stderr: '' }),
  });
  const r = await runInstall(recipeWith([{ kind: 'command', command: 'echo a' }, { kind: 'command', command: 'echo b' }]), ctx);
  assert.deepEqual(r, { ok: true, version: '1.2.3' });
  assert.deepEqual(events.map((e) => e.type), ['step-start', 'step-done', 'step-start', 'step-done', 'verify', 'install-success']);
  assert.equal(events[0].total, 2);
});

test('npm-global：npm 11.16+ 自动带 --allow-scripts，走国内镜像', async () => {
  const ctx = baseCtx();
  await runStep({ kind: 'npm-global', package: '@qwen-code/qwen-cli' }, ctx);
  const installs = installing(ctx.calls);
  assert.equal(installs.length, 1);
  assert.deepEqual(installs[0].a, ['install', '-g', '@qwen-code/qwen-cli', '--registry', NPMMIRROR, '--allow-scripts=@qwen-code/qwen-cli']);
});

test('npm-global：老 npm 不带 --allow-scripts', async () => {
  const ctx = baseCtx();
  ctx.run = async (c, a) => {
    ctx.calls.push({ c, a });
    return c === 'npm' && a[0] === '-v' ? { code: 0, stdout: '10.9.2\n', stderr: '' } : { code: 0, stdout: '', stderr: '' };
  };
  await runStep({ kind: 'npm-global', package: 'gemini-cli-x' }, ctx);
  const installs = installing(ctx.calls);
  assert.equal(installs.length, 1);
  assert.deepEqual(installs[0].a, ['install', '-g', 'gemini-cli-x', '--registry', NPMMIRROR]);
});

test('npm-global：网络失败或镜像缺包时回退官方源，参数保留', async () => {
  for (const stderr of ['npm error code ETIMEDOUT', 'npm error code E404', 'npm error 404 Not Found']) {
    const ctx = baseCtx();
    let n = 0;
    ctx.run = async (c, a) => {
      ctx.calls.push({ c, a });
      if (c === 'npm' && a[0] === '-v') return { code: 0, stdout: '11.17.0\n', stderr: '' };
      n += 1;
      return n === 1 ? { code: 1, stdout: '', stderr } : { code: 0, stdout: 'added 1 package', stderr: '' };
    };
    await runStep({ kind: 'npm-global', package: 'pkg-a' }, ctx);
    const installs = installing(ctx.calls);
    assert.equal(installs.length, 2, stderr);
    assert.ok(installs[1].a.includes(OFFICIAL_REGISTRY), stderr);
    assert.ok(installs[1].a.includes('--allow-scripts=pkg-a'), stderr);
  }
});

test('npm-global：npm 不认 --allow-scripts 时去掉它重试', async () => {
  const ctx = baseCtx();
  let n = 0;
  ctx.run = async (c, a) => {
    ctx.calls.push({ c, a });
    if (c === 'npm' && a[0] === '-v') return { code: 0, stdout: '11.17.0\n', stderr: '' };
    n += 1;
    return n === 1 ? { code: 1, stdout: '', stderr: 'npm error EALLOWSCRIPTS' } : { code: 0, stdout: '', stderr: '' };
  };
  await runStep({ kind: 'npm-global', package: 'pkg-a' }, ctx);
  const installs = installing(ctx.calls);
  assert.equal(installs.length, 2);
  assert.deepEqual(installs[1].a, ['install', '-g', 'pkg-a', '--registry', NPMMIRROR]);
});

test('npm-global：两个源都失败，按最后一次的结果翻译成人话', async () => {
  let n = 0;
  const ctx = baseCtx({
    run: async (c, a) => {
      if (c === 'npm' && a[0] === '-v') return { code: 0, stdout: '11.17.0\n', stderr: '' };
      n += 1;
      return { code: 1, stdout: '', stderr: n === 1 ? 'npm error code ECONNRESET' : 'npm error code EACCES' };
    },
  });
  await assert.rejects(runStep({ kind: 'npm-global', package: 'pkg-a' }, ctx), (e) => e instanceof InstallError && e.info.title === '权限不够或文件被占用' && e.info.canRetry);
});

test('npm-global：超时有专门的提示', async () => {
  const ctx = baseCtx({ run: async (c, a) => (c === 'npm' && a[0] === '-v' ? { code: 0, stdout: '11.17.0\n', stderr: '' } : { code: null, stdout: '', stderr: '', timedOut: true }) });
  await assert.rejects(runStep({ kind: 'npm-global', package: 'pkg-a' }, ctx), (e) => e.info.title === '安装太慢，超时了');
});

test('command 步骤失败：报错带步骤信息并发 step-failed', async () => {
  const events = [];
  const ctx = baseCtx({ emit: (e) => events.push(e), run: async () => ({ code: 1, stdout: '', stderr: 'boom' }) });
  const step = { kind: 'command', command: 'foo bar' };
  await assert.rejects(runInstall(recipeWith([step]), ctx), (e) => e instanceof InstallError && e.step === step && e.info.title === '安装出了点问题');
  assert.equal(events.at(-1).type, 'step-failed');
  assert.equal(events.at(-1).index, 0);
});

test('未知步骤类型是内部错误，不给"重试"按钮', async () => {
  await assert.rejects(runStep({ kind: 'curl | sh' }, baseCtx()), (e) => e.info.canRetry === false && /未知步骤类型/.test(e.info.detail));
});

test('未知依赖类型直接报错，不会带着缺失的依赖往下装', async () => {
  const ctx = baseCtx({ detector: { ...fakeDetector, depSatisfied: async () => ({ ok: false }) } });
  await assert.rejects(runInstall({ ...recipeWith([{ kind: 'command', command: 'x' }]), deps: [{ type: 'python' }] }, ctx), (e) => /依赖不支持/.test(e.info.title) && e.info.canRetry === false);
  assert.equal(ctx.calls.length, 0, '不应该执行任何命令');
});

test('查不到 Node 最新版（nodejs.org 连不上）：翻译成人话，不是裸异常', async () => {
  const ctx = baseCtx({ detector: { ...fakeDetector, depSatisfied: async () => ({ ok: false, node: { found: false, version: null } }) }, fetchText: async () => { throw new Error('request ETIMEDOUT'); } });
  await assert.rejects(runInstall(recipeWith([{ kind: 'command', command: 'x' }]), ctx), (e) => e instanceof InstallError && e.info.title === '网络连不上' && e.info.canRetry);
});

test('script-run（Windows）：预检通过后用 PowerShell 执行', async () => {
  const step = { kind: 'script-run', command: 'irm https://example.com/a.ps1 | iex', preflightUrl: 'https://example.com/a.ps1' };
  const ctx = baseCtx();
  await runStep(step, ctx);
  assert.equal(ctx.calls[0].c.toLowerCase(), 'powershell.exe');
  assert.deepEqual(ctx.calls[0].a, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', step.command]);
  assert.equal(ctx.calls[0].o.raw, true);
});

test('script-run（mac）：用 bash 执行', async () => {
  const step = { kind: 'script-run', command: 'curl -fsSL https://example.com/a.sh | bash' };
  const ctx = baseCtx({ platform: 'darwin' });
  await runStep(step, ctx);
  assert.equal(ctx.calls[0].c, 'bash');
  assert.deepEqual(ctx.calls[0].a, ['-c', step.command]);
  assert.equal(ctx.calls[0].o.raw, true);
});

test('预检发现取回的是网页而不是脚本：不执行，直接给地区限制提示', async () => {
  for (const body of ['<!doctype html><html><body>unavailable</body></html>', '<html>', '   ', '']) {
    const step = { kind: 'script-run', command: 'irm https://example.com/a.ps1 | iex', preflightUrl: 'https://example.com/a.ps1', blockedTitle: '当前地区不可用', blockedDetail: '需要国际网络' };
    const ctx = baseCtx({ fetchText: async () => body });
    await assert.rejects(runStep(step, ctx), (e) => e.info.blocked === true && e.info.title === '当前地区不可用' && e.info.detail === '需要国际网络');
    assert.equal(ctx.calls.length, 0, body);
  }
});

test('预检本身连不上：翻译成网络错误', async () => {
  const step = { kind: 'script-run', command: 'x', preflightUrl: 'https://example.com/a.ps1' };
  const ctx = baseCtx({ fetchText: async () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); } });
  await assert.rejects(runStep(step, ctx), (e) => e.info.title === '网络连不上');
});

test('script-run + elevate：命令写进临时 ps1，用 RunAs 拉起，跑完删掉', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-elev-'));
  let seen = null;
  const ctx = baseCtx({
    tmpDir,
    run: async (c, a) => {
      const ps = a[a.length - 1];
      seen = { c, ps, body: fs.readFileSync(/-File','"([^"]+)"/.exec(ps)[1], 'utf8') };
      return { code: 0, stdout: '', stderr: '' };
    },
  });
  try {
    await runStep({ kind: 'script-run', command: 'Set-ExecutionPolicy -Scope CurrentUser RemoteSigned', elevate: true }, ctx);
    assert.equal(fs.readdirSync(tmpDir).length, 0, '临时 ps1 应该已删除');
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
  assert.equal(seen.c.toLowerCase(), 'powershell.exe');
  assert.ok(seen.ps.includes('-Verb RunAs -Wait -PassThru'));
  assert.equal(seen.body, '\ufeffSet-ExecutionPolicy -Scope CurrentUser RemoteSigned\n');
});

test('script-run 失败时也删掉临时 ps1', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-elev-'));
  const ctx = baseCtx({ tmpDir, run: async (c, a) => { fs.readFileSync(/-File','"([^"]+)"/.exec(a[a.length - 1])[1], 'utf8'); return { code: 1, stdout: '', stderr: 'nope' }; } });
  try {
    await assert.rejects(runStep({ kind: 'script-run', command: 'whoami', elevate: true }, ctx), (e) => e instanceof InstallError);
    assert.equal(fs.readdirSync(tmpDir).length, 0);
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
});

test('download-install：sha256 校验通过才安装，msi 走 RunAs', async () => {
  const ctx = baseCtx();
  const step = { kind: 'download-install', url: 'https://example.com/file.msi', fileName: 'file.msi', checksumUrl: 'https://example.com/SHASUMS256.txt', installer: 'msi' };
  await runStep(step, ctx);
  assert.deepEqual(ctx.calls[0], { download: step.url, dest: path.join(os.tmpdir(), 'butler-file.msi') });
  const ps = ctx.calls.find((x) => x.c === 'powershell.exe');
  assert.ok(ps.a.at(-1).includes("Start-Process msiexec.exe -ArgumentList '/i',"));
  assert.ok(ps.a.at(-1).includes("'/qn','/norestart' -Verb RunAs -Wait -PassThru"));
});

test('download-install：校验不匹配拒绝安装；文件名必须整行精确匹配', async () => {
  for (const text of [`${'b'.repeat(64)}  file.msi\n`, `${H}  xfile.msi\n`, '']) {
    const ctx = baseCtx({ fetchText: async () => text });
    await assert.rejects(runStep({ kind: 'download-install', url: 'https://example.com/file.msi', fileName: 'file.msi', checksumUrl: 'https://example.com/SHASUMS256.txt', installer: 'msi' }, ctx), (e) => e.info.title === '下载文件校验失败');
    assert.equal(ctx.calls.filter((x) => x.c === 'powershell.exe').length, 0, '校验失败不能安装');
  }
});

test('download-install：msiexec 3010（需要重启）算成功', async () => {
  const ctx = baseCtx({ run: async () => ({ code: 3010, stdout: '', stderr: '' }) });
  await runStep({ kind: 'download-install', url: 'https://example.com/file.msi', fileName: 'file.msi', installer: 'msi' }, ctx);
});

test('download-install：未知安装器类型报内部错误', async () => {
  await assert.rejects(runStep({ kind: 'download-install', url: 'https://example.com/a.exe', fileName: 'a.exe', installer: 'exe' }, baseCtx()), (e) => /未知安装器类型/.test(e.info.detail));
});

test('mac pkg：拉起安装器后轮询等用户点完安装', async (t) => {
  const guard = clockGuard(t);
  let polls = 0;
  const ctx = baseCtx({
    platform: 'darwin',
    run: async (c) => {
      if (c === 'open') return { code: 0, stdout: '', stderr: '' };
      polls += 1;
      return polls < 3 ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: 'v26.15.0\n', stderr: '' };
    },
  });
  const notices = [];
  ctx.onNotice = (s) => notices.push(s);
  const pkg = { kind: 'download-install', url: 'https://example.com/a.pkg', fileName: 'a.pkg', installer: 'pkg', waitCheck: 'node -v', postHint: '请在安装窗口里点继续' };
  const p = runInstall({ deps: [{ type: 'node' }], install: { win: [], mac: [pkg] }, verify: { command: 'node -v' } }, ctx);
  for (let i = 0; i < 6; i++) { t.mock.timers.tick(5000); await tick(); }
  const r = await Promise.race([p, guard]);
  assert.deepEqual(r, { ok: true, version: 'v26.15.0' });
  assert.equal(polls, 4, '3 次轮询 + 1 次最终验证');
  assert.deepEqual(notices, ['请在安装窗口里点继续']);
});

test('mac pkg：一直等不到装完就超时退出', async (t) => {
  const guard = clockGuard(t);
  const ctx = baseCtx({ platform: 'darwin', run: async (c) => (c === 'open' ? { code: 0, stdout: '', stderr: '' } : { code: 1, stdout: '', stderr: '' }) });
  const pkg = { kind: 'download-install', url: 'https://example.com/a.pkg', fileName: 'a.pkg', installer: 'pkg', waitCheck: 'node -v', waitCheckMaxMin: 1 };
  const p = runInstall({ deps: [{ type: 'node' }], install: { win: [], mac: [pkg] }, verify: { command: 'node -v' } }, ctx);
  p.catch(() => {}); // 提前挂上处理器：p 会在断言之前就 reject，否则被当成未处理的 rejection
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(5000); await tick(); }
  await assert.rejects(Promise.race([p, guard]), (e) => e.info.title === '还没检测到安装完成');
});

test('mac pkg：等待安装时点取消，立即停下', async (t) => {
  const guard = clockGuard(t);
  const ac = new AbortController();
  const ctx = baseCtx({ platform: 'darwin', signal: ac.signal, run: async (c) => (c === 'open' ? { code: 0, stdout: '', stderr: '' } : { code: 1, stdout: '', stderr: '' }) });
  const pkg = { kind: 'download-install', url: 'https://example.com/a.pkg', fileName: 'a.pkg', installer: 'pkg', waitCheck: 'node -v' };
  const p = runInstall({ deps: [{ type: 'node' }], install: { win: [], mac: [pkg] }, verify: { command: 'node -v' } }, ctx);
  p.catch(() => {});
  t.mock.timers.tick(5000); await tick();
  ac.abort();
  t.mock.timers.tick(5000); await tick();
  await assert.rejects(Promise.race([p, guard]), (e) => e.info.cancelled === true);
});

test('Node 版本不够：自动先插入 Node 升级步骤（升级文案 + 官方校验）', async () => {
  const events = [];
  const ctx = baseCtx({
    index: [{ version: 'v26.15.0', lts: 'Lithium' }],
    emit: (e) => events.push(e),
    detector: { ...fakeDetector, depSatisfied: async () => ({ ok: false, node: { found: true, version: 'v18.20.4' } }) },
    fetchText: async (url) => (String(url).endsWith('SHASUMS256.txt') ? sums('node-v26.15.0-x64.msi') : 'script'),
  });
  await runInstall(recipeWith([{ kind: 'command', command: 'echo a' }]), ctx);
  assert.equal(events[0].label, '升级 Node.js 26.15.0（会弹一次授权窗口，请点"是"）');
  assert.equal(events[0].total, 2);
  assert.equal(ctx.calls[0].download, 'https://nodejs.org/dist/v26.15.0/node-v26.15.0-x64.msi');
});

test('没装 Node：插入"安装 Node.js"步骤；mac 用 pkg', async (t) => {
  const guard = clockGuard(t);
  const ctx = baseCtx({
    platform: 'darwin',
    index: [{ version: 'v26.15.0', lts: 'Lithium' }],
    detector: { ...fakeDetector, depSatisfied: async () => ({ ok: false, node: { found: false, version: null } }) },
    fetchText: async (url) => (String(url).endsWith('SHASUMS256.txt') ? sums('node-v26.15.0.pkg') : 'script'),
    run: async (c) => (c === 'open' || c === 'node' ? { code: 0, stdout: 'v26.15.0\n', stderr: '' } : { code: 0, stdout: 'ok\n', stderr: '' }),
  });
  const p = runInstall({ deps: [{ type: 'node', minVersion: 22 }], install: { win: [], mac: [{ kind: 'command', command: 'echo a' }] }, verify: { command: 'node -v' } }, ctx);
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(5000); await tick(); }
  await Promise.race([p, guard]);
  assert.equal(ctx.calls[0].download, 'https://nodejs.org/dist/v26.15.0/node-v26.15.0.pkg');
});

test('验证：退出码不是 0 但输出里有版本号也算成功（iFlow 这类工具）', async () => {
  const ctx = baseCtx({ run: async (c) => (c === 'iflow' ? { code: 3221226505, stdout: '0.5.19\n', stderr: '' } : { code: 0, stdout: 'ok\n', stderr: '' }) });
  const r = await runInstall(recipeWith([{ kind: 'command', command: 'echo a' }], { command: 'iflow --version', outputPattern: '\\d+\\.\\d+\\.\\d+' }), ctx);
  assert.deepEqual(r, { ok: true, version: '0.5.19' });
});

test('验证：退出码非 0 又没有版本号 → 失败', async () => {
  const events = [];
  const ctx = baseCtx({ emit: (e) => events.push(e), run: async (c) => (c === 'foo' ? { code: 1, stdout: 'Error: cannot find module', stderr: '' } : { code: 0, stdout: 'ok\n', stderr: '' }) });
  await assert.rejects(runInstall(recipeWith([{ kind: 'command', command: 'echo a' }]), ctx), (e) => e.info.title === '装好了但启动验证没通过' && e.info.canRetry);
  assert.equal(events.at(-1).type, 'step-failed');
});

test('取消：已经取消的信号不执行任何命令', async () => {
  const ac = new AbortController();
  ac.abort();
  const ctx = baseCtx({ signal: ac.signal });
  await assert.rejects(runInstall(recipeWith([{ kind: 'command', command: 'echo a' }]), ctx), (e) => e.info.cancelled === true && e.info.canRetry);
  assert.equal(ctx.calls.length, 0);
});

test('取消：步骤中途被杀（aborted）→ 停下并报告取消', async () => {
  const ctx = baseCtx({ run: async (c, a) => (c === 'npm' && a[0] === '-v' ? { code: 0, stdout: '11.17.0\n', stderr: '' } : { code: null, stdout: '', stderr: '', aborted: true }) });
  const events = [];
  ctx.emit = (e) => events.push(e);
  await assert.rejects(runInstall(recipeWith([{ kind: 'npm-global', package: 'pkg-a' }]), ctx), (e) => e.info.cancelled === true);
  assert.equal(events.at(-1).type, 'step-failed');
});

test('require 前置检查：通过就继续，不通过就把"缺什么、怎么补"告诉用户', async () => {
  const okCtx = baseCtx();
  await runStep({ kind: 'require', command: 'git --version', failTitle: '缺 Git', failDetail: '去官网装' }, okCtx);
  assert.deepEqual([okCtx.calls[0].c, okCtx.calls[0].a], ['git', ['--version']]);

  const badCtx = baseCtx({ run: async () => ({ code: 1, stdout: '', stderr: "'git' is not recognized" }) });
  const step = { kind: 'require', command: 'git --version', failTitle: '还需要先装一个 Git', failDetail: '去 gitforwindows.org 装' };
  await assert.rejects(runStep(step, badCtx), (e) => e instanceof InstallError && e.step === step && e.info.title === '还需要先装一个 Git' && e.info.detail === '去 gitforwindows.org 装' && e.info.blocked && e.info.canRetry);

  // 不通过时不能继续后面的安装步骤
  const events = [];
  const ctx = baseCtx({ emit: (e) => events.push(e), run: async (c) => (c === 'git' ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: 'ok\n', stderr: '' }) });
  await assert.rejects(runInstall(recipeWith([{ kind: 'require', command: 'git --version', failTitle: 'x', failDetail: 'y' }, { kind: 'command', command: 'echo install' }]), ctx), (e) => e.info.title === 'x');
  assert.ok(!ctx.calls.some((x) => x.a && x.a[0] === 'install'), '检查没过不能往下装');
  assert.equal(events.at(-1).type, 'step-failed');
  assert.equal(events.at(-1).index, 0);
});

test('download-install：下载中点取消 → 报"取消"而不是普通失败', async () => {
  for (const err of [Object.assign(new Error('aborted'), { name: 'AbortError' }), Object.assign(new Error('已取消'), { code: 'ABORT_ERR' })]) {
    const ctx = baseCtx({ download: async () => { throw err; } });
    await assert.rejects(runStep({ kind: 'download-install', url: 'https://example.com/a.msi', fileName: 'a.msi', installer: 'msi' }, ctx), (e) => e.info.cancelled === true && e.info.canRetry);
  }
});

test('download-install：下载出错要翻译成人话（404 → 没找到安装包，断网 → 网络连不上）', async () => {
  const ctx404 = baseCtx({ download: async () => { throw Object.assign(new Error('HTTP 404: https://example.com/a.msi'), { code: 'HTTP_404' }); } });
  await assert.rejects(runStep({ kind: 'download-install', url: 'https://example.com/a.msi', fileName: 'a.msi', installer: 'msi' }, ctx404), (e) => e.info.title === '没找到这个安装包');
  const ctxNet = baseCtx({ download: async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED'); } });
  await assert.rejects(runStep({ kind: 'download-install', url: 'https://example.com/a.msi', fileName: 'a.msi', installer: 'msi' }, ctxNet), (e) => e.info.title === '网络连不上');
});

test('download-install：装完把临时安装包删掉', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-dl-'));
  const file = path.join(tmpDir, 'butler-a.msi');
  const ctx = baseCtx({ tmpDir, download: async (url, dest) => { fs.writeFileSync(dest, 'x'); ctx.calls.push({ download: url, dest }); } });
  try {
    await runStep({ kind: 'download-install', url: 'https://example.com/a.msi', fileName: 'a.msi', installer: 'msi' }, ctx);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
});

test('npm-global：npm 版本检测也带上取消信号', async () => {
  const ac = new AbortController();
  const ctx = baseCtx({ signal: ac.signal });
  await runStep({ kind: 'npm-global', package: 'pkg-a' }, ctx);
  assert.equal(ctx.calls[0].c, 'npm');
  assert.equal(ctx.calls[0].o.signal, ac.signal, 'npm -v 应该收到取消信号');
});

test('实时动态：取最后一行有内容的输出，去掉颜色码', async () => {
  const seen = [];
  const ctx = baseCtx({ onActivity: (s) => seen.push(s), run: async (c, a, o) => { o.onOutput('out', 'progress 10%\n\u001b[32madded 3 packages\u001b[0m\n\n'); return { code: 0, stdout: '', stderr: '' }; } });
  await runStep({ kind: 'command', command: 'npm i' }, ctx);
  assert.deepEqual(seen, ['added 3 packages']);
});

// ---------- 卸载 ----------

const npmRecipe = {
  id: 'demo', name: 'Demo',
  install: { win: [{ kind: 'npm-global', package: 'demo-cli' }], mac: [] },
  verify: { command: 'demo --version' },
};

function uninstallCtx({ results = [{ installed: true, version: '1.0.0' }, { installed: false, version: null }], run, extra = {} } = {}) {
  const events = [];
  const calls = [];
  const seq = [...results];
  const detector = { detectAgent: async () => seq.shift() || { installed: false, version: null } };
  const ctx = {
    platform: 'win32', emit: (e) => events.push(e), log: () => {}, detector, calls, extraDirs: [],
    run: run || (async (c, a, o) => { calls.push({ c, a, o }); return { code: 0, stdout: 'removed 1 package', stderr: '' }; }),
    ...extra,
  };
  return { ctx, events, calls };
}

test('npm-uninstall：执行 npm uninstall -g <包名> 并带取消信号', async () => {
  const ac = new AbortController();
  const ctx = baseCtx({ signal: ac.signal });
  await runStep({ kind: 'npm-uninstall', package: '@scope/demo' }, ctx);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].c, 'npm');
  assert.deepEqual(ctx.calls[0].a, ['uninstall', '-g', '@scope/demo']);
  assert.equal(ctx.calls[0].o.signal, ac.signal);
  assert.equal(ctx.calls[0].o.timeoutMs, 300000);
});

test('npm-uninstall：失败要翻译成人话；超时有专门提示', async () => {
  const ctxFail = baseCtx({ run: async () => ({ code: 1, stdout: '', stderr: 'npm error code EACCES' }) });
  await assert.rejects(runStep({ kind: 'npm-uninstall', package: 'demo-cli' }, ctxFail), (e) => e.info.title === '权限不够或文件被占用');
  const ctxSlow = baseCtx({ run: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) });
  await assert.rejects(runStep({ kind: 'npm-uninstall', package: 'demo-cli' }, ctxSlow), (e) => e.info.title === '卸载太慢，超时了');
});

test('remove-dir：删除主目录下的子目录', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-home-'));
  try {
    const dir = path.join(home, '.demo');
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'demo.exe'), 'x');
    const ctx = baseCtx({ home });
    await runStep({ kind: 'remove-dir', paths: ['~/.demo'] }, ctx);
    assert.equal(fs.existsSync(dir), false);
    assert.equal(fs.existsSync(home), true, '主目录本身不能动');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('remove-dir：想删主目录以外的东西直接拒绝（双保险）', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-home-'));
  const home = path.join(root, 'home');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(home); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'important');
  try {
    for (const bad of ['/etc', '~/..', '~/../outside', 'C:\\Windows']) {
      const ctx = baseCtx({ home });
      await assert.rejects(runStep({ kind: 'remove-dir', paths: [bad] }, ctx), (e) => e.info.title === '内部错误' && e.info.canRetry === false, bad);
    }
    assert.equal(fs.existsSync(path.join(outside, 'keep.txt')), true, '主目录外的文件不能被删');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('runUninstall：自动推导卸载步骤 → 卸完再验证 → 发 uninstall-success', async () => {
  const { ctx, events, calls } = uninstallCtx();
  const r = await runUninstall(npmRecipe, ctx);
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].a, ['uninstall', '-g', 'demo-cli']);
  assert.deepEqual(events.map((e) => e.type), ['step-start', 'step-done', 'verify', 'uninstall-success']);
  assert.equal(events[0].label, '卸载 Demo');
  assert.equal(events[2].label, '检查是否卸载干净');
});

test('runUninstall：本来就没装 → 告诉用户不用卸', async () => {
  const { ctx, calls } = uninstallCtx({ results: [{ installed: false, version: null }] });
  await assert.rejects(runUninstall(npmRecipe, ctx), (e) => e.info.title === 'Demo 现在没有安装' && e.info.canRetry === false);
  assert.equal(calls.length, 0);
});

test('runUninstall：卸载命令跑完程序还能启动 → 报"还没卸载干净"', async () => {
  const { ctx, events } = uninstallCtx({ results: [{ installed: true, version: '1.0.0' }, { installed: true, version: '1.0.0' }] });
  await assert.rejects(runUninstall(npmRecipe, ctx), (e) => e.info.title === '还没卸载干净' && e.info.canRetry === true);
  assert.equal(events.at(-1).type, 'step-failed');
  assert.equal(events.at(-1).label, '检查是否卸载干净');
});

test('runUninstall：某一步失败 → 翻译成人话并发 step-failed', async () => {
  const { ctx, events } = uninstallCtx({ run: async () => ({ code: 1, stdout: '', stderr: 'npm error code EACCES' }) });
  await assert.rejects(runUninstall(npmRecipe, ctx), (e) => e instanceof InstallError && e.info.title === '权限不够或文件被占用');
  assert.equal(events.at(-1).type, 'step-failed');
  assert.equal(events.at(-1).index, 0);
});

test('runUninstall：点取消 → 报"你取消了卸载"', async () => {
  const ac = new AbortController();
  ac.abort();
  const { ctx, calls } = uninstallCtx({ extra: { signal: ac.signal } });
  await assert.rejects(runUninstall(npmRecipe, ctx), (e) => e.info.cancelled === true && e.info.title === '你取消了卸载');
  assert.equal(calls.length, 0);
});

test('runUninstall：配方显式卸载步骤（先确认装了，再删目录，再验证）', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-home-'));
  try {
    fs.mkdirSync(path.join(home, '.kimi-demo', 'bin'), { recursive: true });
    const recipe = {
      id: 'kimi-demo', name: 'Kimi Demo',
      install: { win: [{ kind: 'script-run', command: 'x' }], mac: [] },
      uninstall: { win: [{ kind: 'remove-dir', label: '删除安装目录', paths: ['~/.kimi-demo'] }], mac: [] },
      verify: { command: 'kimi-demo --version' },
    };
    const { ctx, events, calls } = uninstallCtx({ extra: { home } });
    await runUninstall(recipe, ctx);
    assert.equal(calls.length, 0, '不应该调用 npm');
    assert.equal(fs.existsSync(path.join(home, '.kimi-demo')), false);
    assert.deepEqual(events.map((e) => e.type), ['step-start', 'step-done', 'verify', 'uninstall-success']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('runUninstall：没有卸载方法的配方（脚本安装且没写 uninstall）明确报错', async () => {
  const recipe = { id: 'x', name: 'X', install: { win: [{ kind: 'script-run', command: 'x' }], mac: [] }, verify: { command: 'x --version' } };
  const { ctx } = uninstallCtx();
  await assert.rejects(runUninstall(recipe, ctx), (e) => /没有自动卸载方法/.test(e.info.title) && e.info.canRetry === false);
});
