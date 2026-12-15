const test = require('node:test');
const assert = require('node:assert');
const { splitCommand, detectNode, depSatisfied, detectAgent, checkLogin } = require('../src/main/engine/detector');

const ok = (stdout, extra = {}) => ({ code: 0, stdout, stderr: '', ...extra });

test('splitCommand', () => {
  assert.deepEqual(splitCommand('  gemini   --version '), { command: 'gemini', args: ['--version'] });
  assert.deepEqual(splitCommand('node'), { command: 'node', args: [] });
});

test('detectNode：装了/没装', async () => {
  assert.deepEqual(await detectNode({ run: async () => ok('v24.19.0\n') }), { found: true, version: 'v24.19.0', parsed: { major: 24, minor: 19, patch: 0, raw: 'v24.19.0' } });
  assert.deepEqual(await detectNode({ run: async () => ({ code: 1, stdout: '', stderr: 'not recognized' }) }), { found: false, version: null, parsed: null });
});

test('depSatisfied：按配方规则判断，并带上现状供提示使用', async () => {
  const run = async () => ok('v18.20.4\n');
  assert.equal((await depSatisfied({ type: 'node', minVersion: 22 }, { run })).ok, false);
  assert.equal((await depSatisfied({ type: 'node', minVersion: 18 }, { run })).ok, true);
  const r = await depSatisfied({ type: 'node', minVersion: 22 }, { run });
  assert.equal(r.node.version, 'v18.20.4');
  assert.deepEqual(r.need, { type: 'node', minVersion: 22 });
});

test('detectAgent', async () => {
  const recipe = { verify: { command: 'foo --version' } };
  assert.deepEqual(await detectAgent(recipe, { run: async () => ok('1.2.3\n') }), { installed: true, version: '1.2.3' });
  assert.deepEqual(await detectAgent(recipe, { run: async () => ({ code: 1, stdout: '', stderr: 'foo: command not found\n' }) }), { installed: false, version: 'foo: command not found' });
  // 多行输出取第一行
  assert.equal((await detectAgent(recipe, { run: async () => ok('1.2.3 (build 5)\nmore\n') })).version, '1.2.3 (build 5)');
  // 配了 expectExit 就按它判断（有的工具 --version 退出码不是 0）
  const odd = { verify: { command: 'foo --version', expectExit: 3 } };
  assert.equal((await detectAgent(odd, { run: async () => ({ code: 3, stdout: '9.9.9\n', stderr: '' }) })).installed, true);
});

test('detectAgent 会把配方的额外 PATH 目录传给 run', async () => {
  let opts;
  await detectAgent({ verify: { command: 'kimi --version' } }, { run: async (c, a, o) => { opts = o; return ok('1.0.0\n'); }, platform: 'win32', extraDirs: ['~/.kimi-code/bin'] });
  assert.deepEqual(opts.extraDirs, ['~/.kimi-code/bin']);
  assert.equal(opts.platform, 'win32');
  assert.equal(opts.timeoutMs, 30000);
});

test('detectAgent：--version 退出码不是 0 但输出了版本号，也算已安装（和安装后的验证规则一致）', async () => {
  const recipe = { verify: { command: 'iflow --version', outputPattern: '\\d+\\.\\d+\\.\\d+' } };
  const r = await detectAgent(recipe, { run: async () => ({ code: 3221226505, stdout: '0.5.19\n', stderr: '' }) });
  assert.deepEqual(r, { installed: true, version: '0.5.19' });
  // 没有版本号就还是没装（比如只打印了一堆报错）
  assert.equal((await detectAgent(recipe, { run: async () => ({ code: 1, stdout: 'Error: not installed', stderr: '' }) })).installed, false);
  // 没配 outputPattern 的配方只看退出码
  assert.equal((await detectAgent({ verify: { command: 'x --version' } }, { run: async () => ({ code: 3, stdout: '1.0.0', stderr: '' }) })).installed, false);
});

test('checkLogin：退出码 0 = 已登录；没配 loginCheck 就是 unknown', async () => {
  const recipe = { loginCheck: { command: 'codex login status' } };
  assert.equal(await checkLogin(recipe, { run: async (c, a) => { assert.deepEqual([c, a], ['codex', ['login', 'status']]); return ok('logged in'); } }), 'yes');
  assert.equal(await checkLogin(recipe, { run: async () => ({ code: 1, stdout: '', stderr: 'not logged in' }) }), 'no');
  assert.equal(await checkLogin({}, { run: async () => { throw new Error('不应该执行命令'); } }), 'unknown');
  assert.equal(await checkLogin({ loginCheck: { command: 'x status', expectExit: 2 } }, { run: async () => ({ code: 2, stdout: '', stderr: '' }) }), 'yes');
});
