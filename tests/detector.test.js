const test = require('node:test');
const assert = require('node:assert');
const { parseVersion, splitCommand, detectNode, depSatisfied, detectAgent } = require('../src/main/engine/detector');

test('parseVersion 解析各种输出格式', () => {
  assert.deepEqual(parseVersion('v22.14.0'), { major: 22, minor: 14, patch: 0 });
  assert.deepEqual(parseVersion('1.2.3 (some extra text)'), { major: 1, minor: 2, patch: 3 });
  assert.equal(parseVersion('no version here'), null);
  assert.equal(parseVersion(''), null);
});

test('splitCommand 拆分命令与参数', () => {
  assert.deepEqual(splitCommand('gemini --version'), { command: 'gemini', args: ['--version'] });
  assert.deepEqual(splitCommand('codex login'), { command: 'codex', args: ['login'] });
});

test('detectNode：有 node 返回大版本号', async () => {
  const fakeRun = async (cmd, args) => (cmd === 'node' ? { code: 0, stdout: 'v24.19.0\n', stderr: '' } : { code: 1, stdout: '', stderr: '' });
  const n = await detectNode({ run: fakeRun });
  assert.ok(n.found);
  assert.equal(n.major, 24);
});

test('depSatisfied：node 版本低于要求判不满足', async () => {
  const fakeRun = async () => ({ code: 0, stdout: 'v18.0.0\n', stderr: '' });
  const st = await depSatisfied({ type: 'node', minVersion: 20 }, { run: fakeRun });
  assert.equal(st.ok, false);
  const st2 = await depSatisfied({ type: 'node', minVersion: 18 }, { run: fakeRun });
  assert.equal(st2.ok, true);
});

test('detectAgent：verify 退出码 0 判已安装', async () => {
  const recipe = { verify: { command: 'claude --version', expectExit: 0 } };
  const d = await detectAgent(recipe, { run: async () => ({ code: 0, stdout: '2.0.0 (Claude Code)\n', stderr: '' }) });
  assert.ok(d.installed);
  assert.ok(d.version.includes('2.0.0'));
  const d2 = await detectAgent(recipe, { run: async () => ({ code: 1, stdout: '', stderr: 'not found' }) });
  assert.equal(d2.installed, false);
});
