const test = require('node:test');
const assert = require('node:assert');
const { pickNodeVersion, buildNodeSteps } = require('../src/main/engine/node-installer');

const fakeIndex = [
  { version: 'v25.0.0', lts: false },
  { version: 'v24.1.0', lts: 'Kod' },
  { version: 'v23.9.0', lts: false },
  { version: 'v22.12.0', lts: 'Jod' },
];

test('选最新 LTS 24 线', async () => {
  const v = await pickNodeVersion({ fetchJson: async () => fakeIndex });
  assert.equal(v, 'v24.1.0');
});

test('24 线没有可用 LTS 时回退 22 线', async () => {
  const v = await pickNodeVersion({ fetchJson: async () => fakeIndex.filter((x) => !x.version.startsWith('v24.')) });
  assert.equal(v, 'v22.12.0');
});

test('dist index 为空报错', async () => {
  await assert.rejects(() => pickNodeVersion({ fetchJson: async () => [] }));
});

test('win32 生成 msi 下载步骤（含官方 SHASUMS 校验）', async () => {
  const steps = await buildNodeSteps('win32', { fetchJson: async () => fakeIndex });
  assert.equal(steps.length, 1);
  const s = steps[0];
  assert.equal(s.kind, 'download-install');
  assert.equal(s.installer, 'msi');
  assert.equal(s.url, 'https://nodejs.org/dist/v24.1.0/node-v24.1.0-x64.msi');
  assert.equal(s.checksumUrl, 'https://nodejs.org/dist/v24.1.0/SHASUMS256.txt');
  assert.ok(s.label.includes('点"是"'));
});

test('darwin 生成 pkg 步骤', async () => {
  const steps = await buildNodeSteps('darwin', { fetchJson: async () => fakeIndex });
  assert.equal(steps[0].installer, 'pkg');
  assert.equal(steps[0].url, 'https://nodejs.org/dist/v24.1.0/node-v24.1.0.pkg');
  assert.ok(steps[0].postHint.includes('安装窗口'));
});
