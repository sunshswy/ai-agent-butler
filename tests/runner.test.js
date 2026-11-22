const test = require('node:test');
const assert = require('node:assert');
const { runCommand, buildEnv, knownDirs, quoteJoin, decodeBuf, killTree } = require('../src/main/engine/runner');

test('跑真实 node 命令捕获 stdout', async () => {
  // 注意：JS 里用单引号，避免和 Windows cmd 的外层双引号打架
  const r = await runCommand('node', ['-e', "console.log('ok')"], { timeoutMs: 20000 });
  assert.equal(r.code, 0);
  assert.ok(r.stdout.includes('ok'));
});

test('超时返回 timedOut=true', async () => {
  const r = await runCommand('node', ['-e', 'setTimeout(()=>{},5000)'], { timeoutMs: 500 });
  assert.equal(r.timedOut, true);
  assert.equal(r.code, null);
});

test('PATH 已增强包含 Node 已知安装目录', () => {
  const env = buildEnv('win32');
  assert.ok(env.PATH.includes('Program Files\\nodejs'));
  assert.ok(env.PATH.includes('npm'));
  const k = knownDirs('darwin', '/home/x');
  assert.ok(k.some((p) => p.includes('.local/bin')));
});

test('win32 knownDirs 包含 claude 原生安装器的 .local\\bin（P0-1 回归）', () => {
  const k = knownDirs('win32', 'C:\\Users\\t');
  assert.ok(k.some((p) => p.includes('.local') && p.includes('bin')), '缺 .local\\bin 会导致 claude 装完验证失败死循环');
});

test('decodeBuf：GBK 字节正确解码（中文 Windows cmd 输出）', () => {
  // '中' 的 GBK 编码是 D6 D0，它不是合法 UTF-8，必须回退 GBK
  assert.equal(decodeBuf(Buffer.from([0xd6, 0xd0])), '中');
  assert.equal(decodeBuf(Buffer.from('hello')), 'hello'); // 纯 ASCII 两种解码都一样
  assert.equal(decodeBuf(Buffer.alloc(0)), '');
});

test('killTree 已导出（超时杀进程树防孤儿 npm）', () => {
  assert.equal(typeof killTree, 'function');
});

test('quoteJoin 给含空格的参数加引号', () => {
  assert.equal(quoteJoin('msiexec', ['/i', 'C:\\my dir\\a.msi', '/qn']), 'msiexec /i "C:\\my dir\\a.msi" /qn');
});

test('Windows cmd 包装模式能解析 .cmd 垫片（npm -v）', async () => {
  if (process.platform !== 'win32') return; // 仅 Windows 有意义
  const r = await runCommand('npm', ['-v'], { timeoutMs: 30000 });
  assert.equal(r.code, 0, `npm -v 失败: ${r.stderr}`);
  assert.ok(/\d+\.\d+\.\d+/.test(r.stdout));
});
