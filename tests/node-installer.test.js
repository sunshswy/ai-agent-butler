const test = require('node:test');
const assert = require('node:assert');
const { pickNodeVersion, buildNodeSteps, INDEX_URL } = require('../src/main/engine/node-installer');

const index = [
  { version: 'v27.0.0-alpha.0.3.0', lts: false },
  { version: 'v26.15.0', lts: 'Lithium' },
  { version: 'v24.19.0', lts: 'Kod' },
];

test('pickNodeVersion：优先用注入的 index', async () => {
  assert.equal(await pickNodeVersion({ index }), 'v26.15.0');
});

test('pickNodeVersion：fetchJson / fetchText 两条路都能取到', async () => {
  assert.equal(await pickNodeVersion({ fetchJson: async (url) => { assert.equal(url, INDEX_URL); return index; } }), 'v26.15.0');
  assert.equal(await pickNodeVersion({ fetchText: async (url, o) => { assert.equal(url, INDEX_URL); assert.ok(o.timeoutMs > 0); return JSON.stringify(index); } }), 'v26.15.0');
});

test('pickNodeVersion：没有 LTS 或返回垃圾要明确报错', async () => {
  await assert.rejects(pickNodeVersion({ index: [{ version: 'v27.0.0', lts: false }] }), /LTS/);
  await assert.rejects(pickNodeVersion({ fetchText: async () => '<html>blocked</html>' }));
  await assert.rejects(pickNodeVersion({ fetchText: async () => { throw new Error('request ETIMEDOUT'); } }), /ETIMEDOUT/);
});

test('buildNodeSteps（Windows）：msi + 官方校验 + 提示授权窗口', async () => {
  const [s] = await buildNodeSteps('win32', { index }, { current: { found: false, version: null } });
  assert.equal(s.kind, 'download-install');
  assert.equal(s.installer, 'msi');
  assert.equal(s.url, 'https://nodejs.org/dist/v26.15.0/node-v26.15.0-x64.msi');
  assert.equal(s.checksumUrl, 'https://nodejs.org/dist/v26.15.0/SHASUMS256.txt');
  assert.equal(s.label, '安装 Node.js 26.15.0（会弹一次授权窗口，请点"是"）');
  assert.ok(s.detail.includes('需要 Node.js'));
  assert.equal(s.waitCheck, undefined);
});

test('buildNodeSteps：已有旧版本时文案是"升级"并说明原因', async () => {
  const [s] = await buildNodeSteps('win32', { index }, { current: { found: true, version: 'v18.20.4' } });
  assert.ok(s.label.startsWith('升级 Node.js 26.15.0'));
  assert.ok(s.detail.includes('v18.20.4') && s.detail.includes('26.15.0'));
});

test('buildNodeSteps（mac）：pkg + 轮询等待 + 图形安装提示', async () => {
  const [s] = await buildNodeSteps('darwin', { index });
  assert.equal(s.fileName, 'node-v26.15.0.pkg');
  assert.equal(s.installer, 'pkg');
  assert.equal(s.waitCheck, 'node -v');
  assert.ok(s.postHint.includes('安装窗口'));
  assert.ok(!s.label.includes('授权窗口'));
});
