const test = require('node:test');
const assert = require('node:assert');
const { runInstall, runStep, InstallError, NPMMIRROR } = require('../src/main/engine/executor');

const fakeDetector = {
  depSatisfied: async () => ({ ok: true }),
  splitCommand: (c) => ({ command: c.split(/\s+/)[0], args: c.split(/\s+/).slice(1) }),
};

const H = 'a'.repeat(64); // 64 位十六进制，符合 checksum 正则

function baseCtx(over = {}) {
  return {
    platform: 'win32',
    run: async () => ({ code: 0, stdout: 'ok', stderr: '' }),
    download: async () => {},
    sha256: async () => H,
    httpText: async () => `${H}  file.msi\n`,
    detector: fakeDetector,
    emit: () => {},
    log: () => {},
    ...over,
  };
}

const simpleRecipe = (winSteps) => ({
  id: 't', deps: [],
  install: { win: winSteps, mac: winSteps },
  verify: { command: 'fakeagent --version', expectExit: 0 },
});

test('顺序执行步骤并发出成对事件，最后验证成功', async () => {
  const events = [];
  const calls = [];
  const ctx = baseCtx({
    emit: (e) => events.push(e),
    run: async (c, a) => { calls.push([c, ...a]); return { code: 0, stdout: '1.0.0', stderr: '' }; },
  });
  const r = await runInstall(simpleRecipe([
    { kind: 'command', command: 'echo step1' },
    { kind: 'command', command: 'echo step2' },
  ]), ctx);
  assert.ok(r.ok && r.version === '1.0.0');
  const starts = events.filter((e) => e.type === 'step-start');
  const dones = events.filter((e) => e.type === 'step-done');
  assert.equal(starts.length, 2);
  assert.equal(dones.length, 2);
  assert.deepEqual(starts.map((e) => e.index), [0, 1]);
  assert.ok(events.some((e) => e.type === 'install-success'));
  assert.ok(events.some((e) => e.type === 'verify'));
  // 最后一次调用是 verify 命令
  assert.deepEqual(calls[calls.length - 1], ['fakeagent', '--version']);
});

test('npm-global 网络失败自动回退官方源重试成功', async () => {
  const calls = [];
  const ctx = baseCtx({
    run: async (c, a) => {
      calls.push([c, ...a]);
      if (c === 'npm' && a.includes('--registry')) return { code: 1, stdout: '', stderr: 'npm ERR! network ECONNRESET' };
      return { code: 0, stdout: '', stderr: '' };
    },
  });
  const r = await runInstall(simpleRecipe([{ kind: 'npm-global', package: 'pkg-a' }]), ctx);
  assert.ok(r.ok);
  const npmCalls = calls.filter((x) => x[0] === 'npm'); // 排除 verify 的调用
  assert.equal(npmCalls.length, 2, '应重试一次');
  assert.ok(npmCalls[0].includes(NPMMIRROR));
  assert.ok(!npmCalls[1].includes('--registry'));
});

test('步骤失败抛 InstallError 且带人话与 step-failed 事件', async () => {
  const events = [];
  const ctx = baseCtx({
    emit: (e) => events.push(e),
    run: async () => ({ code: 1, stdout: '', stderr: 'ENOENT: no such file' }),
  });
  await assert.rejects(
    () => runInstall(simpleRecipe([{ kind: 'command', command: 'boom' }]), ctx),
    (e) => e instanceof InstallError && e.info.title === '没找到需要的程序'
  );
  const failed = events.find((e) => e.type === 'step-failed');
  assert.ok(failed && failed.error.title === '没找到需要的程序');
});

test('下载校验不匹配 → 拒绝安装（防损坏/篡改）', async () => {
  const ctx = baseCtx({ sha256: async () => 'WRONGHASH' });
  const step = { kind: 'download-install', url: 'https://x/file.msi', fileName: 'file.msi', checksumUrl: 'https://x/SHA', installer: 'msi' };
  await assert.rejects(
    () => runStep(step, ctx),
    (e) => e instanceof InstallError && e.info.title === '下载文件校验失败'
  );
});

test('下载校验通过 → PowerShell RunAs 提权安装（真正弹 UAC）', async () => {
  const psCalls = [];
  const ctx = baseCtx({
    run: async (c, a) => { if (c === 'powershell.exe') psCalls.push(a); return { code: 0, stdout: '', stderr: '' }; },
  });
  const step = { kind: 'download-install', url: 'https://x/file.msi', fileName: 'file.msi', checksumUrl: 'https://x/SHA', installer: 'msi' };
  await runStep(step, ctx);
  assert.equal(psCalls.length, 1, '必须经 powershell RunAs，直接 msiexec /qn 非提权会静默失败');
  const psCmd = psCalls[0].find((x) => /Start-Process/.test(x));
  assert.ok(psCmd.includes('-Verb RunAs'), '缺 RunAs 就不会弹授权窗');
  assert.ok(psCmd.includes('file.msi'));
});

test('msiexec 3010（需重启）视为成功', async () => {
  const ctx = baseCtx({ run: async () => ({ code: 3010, stdout: '', stderr: '' }) });
  const step = { kind: 'download-install', url: 'https://x/file.msi', fileName: 'file.msi', checksumUrl: 'https://x/SHA', installer: 'msi' };
  await runStep(step, ctx); // 不抛即通过
});

test('checksum 整行精确匹配：xa.msi 不能冒充 a.msi', async () => {
  const ctx = baseCtx({
    httpText: async () => `${'b'.repeat(64)}  xa.msi\n`,
  });
  const step = { kind: 'download-install', url: 'https://x/a.msi', fileName: 'a.msi', checksumUrl: 'https://x/SHA', installer: 'msi' };
  await assert.rejects(
    () => runStep(step, ctx),
    (e) => e instanceof InstallError && e.info.title === '下载文件校验失败'
  );
});

test('npm 404（镜像缺包）也回退官方源', async () => {
  const calls = [];
  const ctx = baseCtx({
    run: async (c, a) => {
      calls.push([c, ...a]);
      if (c === 'npm' && a.includes('--registry')) return { code: 1, stdout: 'npm ERR! code E404', stderr: 'npm ERR! 404 Not Found - GET https://registry.npmmirror.com/pkg-b' };
      return { code: 0, stdout: '', stderr: '' };
    },
  });
  const r = await runInstall(simpleRecipe([{ kind: 'npm-global', package: 'pkg-b' }]), ctx);
  assert.ok(r.ok);
  const npmCalls = calls.filter((x) => x[0] === 'npm');
  assert.equal(npmCalls.length, 2, '404 也应重试官方源');
});

test('mac pkg 安装后轮询 waitCheck 直到命令成功', async () => {
  let tries = 0;
  const ctx = baseCtx({
    platform: 'darwin',
    httpText: async () => `${H}  file.pkg\n`,
    run: async (c) => {
      if (c === 'open') return { code: 0, stdout: '', stderr: '' };
      if (c === 'node') { tries += 1; return tries >= 2 ? { code: 0, stdout: 'v24.0.0', stderr: '' } : { code: 1, stdout: '', stderr: '' }; }
      return { code: 0, stdout: '', stderr: '' };
    },
    onNotice: () => {},
  });
  const step = { kind: 'download-install', url: 'https://x/file.pkg', fileName: 'file.pkg', checksumUrl: 'https://x/SHA', installer: 'pkg', postHint: 'hint', waitCheck: 'node -v', waitCheckMaxMin: 1 };
  const t0 = Date.now();
  await runStep(step, ctx);
  assert.ok(tries >= 2, '第一次失败应继续轮询');
  assert.ok(Date.now() - t0 >= 5000, '轮询间隔 5 秒');
});

test('mac pkg 安装后发出引导通知', async () => {
  let noticed = null;
  const ctx = baseCtx({
    platform: 'darwin',
    httpText: async () => `${H}  file.pkg\n`,
    run: async (c) => { assert.equal(c, 'open'); return { code: 0, stdout: '', stderr: '' }; },
    onNotice: (m) => { noticed = m; },
  });
  const step = { kind: 'download-install', url: 'https://x/file.pkg', fileName: 'file.pkg', checksumUrl: 'https://x/SHA', installer: 'pkg', postHint: '请在弹出的安装窗口里点继续' };
  await runStep(step, ctx);
  assert.ok(noticed.includes('安装窗口'));
});

test('node 依赖不满足 → 自动插入 Node 安装步骤', async () => {
  const events = [];
  const detector = {
    depSatisfied: async () => ({ ok: false, need: 20, node: { found: false } }),
    splitCommand: fakeDetector.splitCommand,
  };
  const ctx = baseCtx({
    detector,
    emit: (e) => events.push(e),
    httpText: async () => `${H}  node-v24.1.0-x64.msi\n`,
    fetchJson: async () => [{ version: 'v24.1.0', lts: 'Kod' }, { version: 'v22.12.0', lts: 'Jod' }],
    run: async () => ({ code: 0, stdout: 'ok', stderr: '' }),
  });
  const recipe = {
    id: 't', deps: [{ type: 'node', minVersion: 20 }],
    install: { win: [{ kind: 'command', command: 'echo agent' }], mac: [{ kind: 'command', command: 'echo agent' }] },
    verify: { command: 'fakeagent --version', expectExit: 0 },
  };
  const r = await runInstall(recipe, ctx);
  assert.ok(r.ok);
  const starts = events.filter((e) => e.type === 'step-start');
  assert.equal(starts.length, 2, '应有一个 node-install + 一个 agent 步骤');
  assert.ok(starts[0].label.includes('Node.js'));
});

test('verify 失败 → 判定安装失败而非假成功', async () => {
  const ctx = baseCtx({ run: async (c) => (c === 'fakeagent' ? { code: 1, stdout: '', stderr: '' } : { code: 0, stdout: '', stderr: '' }) });
  await assert.rejects(
    () => runInstall(simpleRecipe([{ kind: 'command', command: 'echo x' }]), ctx),
    (e) => e instanceof InstallError && e.info.title === '装好了但启动验证没通过'
  );
});
