const test = require('node:test');
const assert = require('node:assert');
const { runCommand, buildEnv, knownDirs, expandHome, quoteJoin, decodeBuf, killTree } = require('../src/main/engine/runner');

const isWin = process.platform === 'win32';
// Windows 路径断言（path.join 的分隔符跟随当前系统，只能在 Windows 上验证）
const winTest = (name, fn) => test(name, { skip: !isWin && '仅 Windows' }, fn);
const macTest = (name, fn) => test(name, { skip: isWin && '仅 macOS/Linux' }, fn);

test('跑真实 node 命令捕获 stdout', async () => {
  const r = await runCommand('node', ['-e', 'console.log(1+1)']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), '2');
});

test('退出码和 stderr 原样返回', async () => {
  const r = await runCommand('node', ['-e', 'console.error(123);process.exit(3)']);
  assert.equal(r.code, 3);
  assert.equal(r.stderr.trim(), '123');
});

// 已知限制：参数里不能嵌套双引号（cmd 包装做不到）。白名单里的命令都不带引号
test('Windows 上 cmd 特殊字符不会被当成重定向', { skip: !isWin }, async () => {
  const r = await runCommand('node', ['-e', "console.log(1>0 ? 'a b' : 'c')"]);
  assert.equal(r.stdout.trim(), 'a b');
});

test('超时会结束并标记 timedOut', async () => {
  const r = await runCommand('node', ['-e', 'setTimeout(()=>{},5000)'], { timeoutMs: 300 });
  assert.equal(r.timedOut, true);
  assert.equal(r.code, null);
});

test('命令不存在：Windows 走 cmd 包装，拿到的是非 0 退出码', { skip: !isWin }, async () => {
  const r = await runCommand('definitely-not-a-real-cmd-xyz', ['--version'], { timeoutMs: 10000 });
  assert.notEqual(r.code, 0);
  assert.ok(/not recognized|不是内部或外部命令|无法将/i.test(r.stderr + r.stdout));
});

winTest('knownDirs：Windows 的常见安装目录', () => {
  const win = knownDirs('win32', 'C:\\Users\\t');
  assert.ok(win.includes('C:\\Program Files\\nodejs'));
  assert.ok(win.includes('C:\\Users\\t\\AppData\\Roaming\\npm'));
  assert.ok(win.includes('C:\\Users\\t\\.local\\bin'));
  // 刚装完 Git for Windows 的用户不用重启工具，重试就能找到 git
  assert.ok(win.includes('C:\\Program Files\\Git\\cmd'));
  assert.ok(win.includes('C:\\Users\\t\\AppData\\Local\\Programs\\Git\\cmd'));
});

macTest('knownDirs：mac/Linux 的常见安装目录', () => {
  const mac = knownDirs('darwin', '/Users/t');
  assert.ok(mac.includes('/usr/local/bin') && mac.includes('/opt/homebrew/bin') && mac.includes('/Users/t/.local/bin'));
});

winTest('expandHome：Windows 主目录按反斜杠展开', () => {
  assert.equal(expandHome('~', 'C:\\Users\\t'), 'C:\\Users\\t');
  assert.equal(expandHome('~/.kimi-code/bin', 'C:\\Users\\t'), 'C:\\Users\\t\\.kimi-code\\bin');
  assert.equal(expandHome('D:\\tools', 'C:\\Users\\t'), 'D:\\tools');
});

macTest('expandHome：mac/Linux 主目录按正斜杠展开', () => {
  assert.equal(expandHome('~', '/Users/t'), '/Users/t');
  assert.equal(expandHome('~/.kimi-code/bin', '/Users/t'), '/Users/t/.kimi-code/bin');
  assert.equal(expandHome('~/bin', '/Users/t'), '/Users/t/bin');
  assert.equal(expandHome('/opt/tools', '/Users/t'), '/opt/tools');
});

winTest('buildEnv：Windows 的 PATH = 原 PATH + 已知目录 + 配方的额外目录', () => {
  const env = buildEnv('win32', ['~/.kimi-code/bin', 'D:\\tools'], 'C:\\Users\\T U');
  const parts = env.PATH.split(';');
  for (const d of ['C:\\Program Files\\nodejs', 'C:\\Users\\T U\\AppData\\Roaming\\npm', 'C:\\Users\\T U\\.local\\bin', 'C:\\Users\\T U\\.kimi-code\\bin', 'D:\\tools']) assert.ok(parts.includes(d), d);
});

macTest('buildEnv：mac 的 PATH = 原 PATH + 已知目录 + 配方的额外目录', () => {
  const mac = buildEnv('darwin', [], '/Users/t').PATH.split(':');
  assert.ok(mac.includes('/opt/homebrew/bin') && mac.includes('/Users/t/.npm-global/bin'));
});

test('buildEnv：没有 PATH 时也有兜底', () => {
  const saved = process.env.PATH;
  delete process.env.PATH;
  try {
    assert.ok(buildEnv('win32', [], 'C:\\Users\\t').PATH.startsWith('C:\\Windows\\System32;'));
    assert.ok(buildEnv('darwin', [], '/Users/t').PATH.startsWith('/usr/bin:/bin:'));
  } finally { process.env.PATH = saved; }
});

test('decodeBuf：UTF-8 严格优先，失败回退 GBK（中文 Windows 的报错）', () => {
  assert.equal(decodeBuf(new TextEncoder().encode('安装成功')), '安装成功');
  assert.equal(decodeBuf(Buffer.from([0xd6, 0xd0, 0xce, 0xc4])), '中文');
  assert.equal(decodeBuf(Buffer.alloc(0)), '');
  assert.equal(decodeBuf(null), '');
});

test('quoteJoin：含空格或 cmd 特殊字符的参数加引号', () => {
  assert.equal(quoteJoin('node', ['-e', 'setTimeout(()=>{},1000)']), 'node -e "setTimeout(()=>{},1000)"');
  assert.equal(quoteJoin('npm', ['install', '-g', 'pkg']), 'npm install -g pkg');
  assert.equal(quoteJoin('node', ['a b', 'x|y']), 'node "a b" "x|y"');
});

test('取消：中途 abort 返回 aborted', async () => {
  const ac = new AbortController();
  const p = runCommand('node', ['-e', 'setTimeout(()=>{},10000)'], { signal: ac.signal });
  setTimeout(() => ac.abort(), 300);
  const r = await p;
  assert.equal(r.aborted, true);
  assert.equal(r.code, null);
});

test('取消：已经 abort 的信号直接返回，不启动进程', async () => {
  const ac = new AbortController();
  ac.abort();
  const r = await runCommand('node', ['-e', 'console.log("should not run")'], { signal: ac.signal });
  assert.equal(r.aborted, true);
  assert.equal(r.stdout, '');
});

test('取消会杀掉整棵进程树，不留孤儿', { skip: !isWin, timeout: 40000 }, async () => {
  const count = async () => ((await runCommand('tasklist', ['/FI', 'IMAGENAME eq ping.exe', '/NH'], { raw: true })).stdout.match(/ping\.exe/gi) || []).length;
  const before = await count();
  const ac = new AbortController();
  const p = runCommand('ping', ['-n', '60', '127.0.0.1'], { signal: ac.signal, timeoutMs: 40000 });
  await new Promise((r) => setTimeout(r, 1500));
  ac.abort();
  assert.equal((await p).aborted, true);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok((await count()) <= before, 'ping.exe 没被杀干净');
});

test('killTree：没有 pid 时不抛错', () => {
  assert.doesNotThrow(() => killTree({}, 'win32'));
  assert.doesNotThrow(() => killTree({}, 'darwin'));
});
