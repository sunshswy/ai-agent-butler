const test = require('node:test');
const assert = require('node:assert');
const { runDiagnostics, formatDiagnostics, proxyInfo, SITES } = require('../src/main/engine/diagnostics');

const GB = 2 ** 30;

function fakeRun(over = {}) {
  return async (c, a) => {
    if (c === 'node') return over.node || { code: 0, stdout: 'v24.19.0\n', stderr: '' };
    if (c === 'npm' && a[0] === '-v') return { code: 0, stdout: '11.17.0\n', stderr: '' };
    if (c === 'npm' && a[2] === 'registry') return { code: 0, stdout: 'https://registry.npmmirror.com/\n', stderr: '' };
    return { code: 0, stdout: 'null\n', stderr: '' };
  };
}

const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

test('体检：每项都有分级和说明', async () => {
  const probe = async (url) => (url.includes('google') ? { ok: false, error: 'ETIMEDOUT', ms: 6001 } : { ok: true, status: 200, ms: 50 });
  const checks = await runDiagnostics({ run: fakeRun(), probe, freeBytes: 20 * GB, env: {} });
  const m = byId(checks);
  assert.equal(m.node.level, 'ok');
  assert.ok(m.node.summary.includes('24.19.0'));
  assert.equal(m.npm.level, 'ok');
  assert.ok(m.npm.summary.includes('npmmirror'));
  assert.equal(m.disk.level, 'ok');
  assert.equal(m.proxy.level, 'ok');
  assert.equal(m['net-mirror'].level, 'ok');
  assert.equal(m['net-global'].level, 'warn');
  assert.ok(m['net-global'].summary.includes('连不上'));
  assert.ok(m['net-global'].detail.includes('国际网络'));
  assert.equal(checks.length, 4 + SITES.length);
});

test('体检：磁盘紧张要给出严重程度', async () => {
  const probe = async () => ({ ok: true, status: 200, ms: 10 });
  const fail = byId(await runDiagnostics({ run: fakeRun(), probe, freeBytes: 0.9 * GB, env: {} }));
  assert.equal(fail.disk.level, 'fail');
  const warn = byId(await runDiagnostics({ run: fakeRun(), probe, freeBytes: 5 * GB, env: {} }));
  assert.equal(warn.disk.level, 'warn');
});

test('体检：国内软件源连不上算 fail，GitHub 连不上只是 warn', async () => {
  const probe = async (url) => (url.includes('npmmirror') || url.includes('github') ? { ok: false, error: 'ECONNREFUSED', ms: 30 } : { ok: true, status: 200, ms: 10 });
  const m = byId(await runDiagnostics({ run: fakeRun(), probe, freeBytes: 20 * GB, env: {} }));
  assert.equal(m['net-mirror'].level, 'fail');
  assert.equal(m['net-github'].level, 'warn');
});

test('体检：连不上时给简短原因，超时显示"超时"而不是一串英文', async () => {
  const probe = async () => ({ ok: false, error: 'TIMEOUT', ms: 6001 });
  const m = byId(await runDiagnostics({ run: fakeRun(), probe, freeBytes: 20 * GB, env: {} }));
  assert.ok(m['net-global'].summary.includes('连不上（超时）'), m['net-global'].summary);
  assert.ok(!/TIMEOUT/.test(m['net-global'].summary));
  const probe2 = async () => ({ ok: false, error: 'ERR_NAME_NOT_RESOLVED', ms: 20 });
  const m2 = byId(await runDiagnostics({ run: fakeRun(), probe: probe2, freeBytes: 20 * GB, env: {} }));
  assert.ok(m2['net-global'].summary.includes('连不上（ERR_NAME_NOT_RESOLVED）'));
});

test('体检：没有 Node 时是 warn 而不是 fail（工具会自动帮装）', async () => {
  const probe = async () => ({ ok: true, status: 200, ms: 10 });
  const m = byId(await runDiagnostics({ run: fakeRun({ node: { code: 1, stdout: '', stderr: 'not recognized' } }), probe, freeBytes: 20 * GB, env: {} }));
  assert.equal(m.node.level, 'warn');
  assert.ok(m.node.detail.includes('自动'));
});

test('代理识别：大小写 env 都认', () => {
  assert.equal(proxyInfo({ HTTPS_PROXY: 'http://127.0.0.1:7890' }), 'http://127.0.0.1:7890');
  assert.equal(proxyInfo({ https_proxy: 'http://127.0.0.1:7890 ' }), 'http://127.0.0.1:7890');
  assert.equal(proxyInfo({ ALL_PROXY: 'socks5://127.0.0.1:1' }), 'socks5://127.0.0.1:1');
  assert.equal(proxyInfo({}), '');
});

test('体检报告文本可读且分级标记正确', () => {
  const text = formatDiagnostics([
    { id: 'node', level: 'ok', summary: 'Node.js v24.19.0', detail: '' },
    { id: 'disk', level: 'fail', summary: '系统盘剩余 0.9 GB', detail: '空间太少了' },
    { id: 'proxy', level: 'info', summary: '设置了代理：x', detail: '' },
  ], { platform: 'Windows', appVersion: '0.2.0', time: '2026/12/15 10:00:00' });
  assert.ok(text.includes('✅ Node.js v24.19.0'));
  assert.ok(text.includes('❌ 系统盘剩余 0.9 GB\n     空间太少了'));
  assert.ok(text.includes('ℹ️ 设置了代理：x'));
  assert.ok(text.includes('0.2.0'));
});
