const test = require('node:test');
const assert = require('node:assert');
const { parseVersion, cmp, isNewer, nodeSatisfied, pickLts, npmSupportsAllowScripts } = require('../src/main/engine/nodeversion');

test('parseVersion 解析各种输出格式', () => {
  assert.deepEqual(parseVersion('v22.14.0'), { major: 22, minor: 14, patch: 0, raw: 'v22.14.0' });
  assert.deepEqual(parseVersion('GitHub Copilot CLI 1.0.125.'), { major: 1, minor: 0, patch: 125, raw: '1.0.125' });
  assert.equal(parseVersion('no version here'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(undefined), null);
});

test('cmp 按大.小.补丁比较', () => {
  assert.ok(cmp(parseVersion('24.16.0'), parseVersion('24.15.9')) > 0);
  assert.ok(cmp(parseVersion('24.16.0'), parseVersion('25.0.0')) < 0);
  assert.equal(cmp(parseVersion('26.1.0'), parseVersion('26.1.0')), 0);
});

test('minVersion 只卡大版本', () => {
  assert.equal(nodeSatisfied(parseVersion('v22.0.0'), { minVersion: 22 }), true);
  assert.equal(nodeSatisfied(parseVersion('v21.9.9'), { minVersion: 22 }), false);
  assert.equal(nodeSatisfied(parseVersion('v24.19.0'), {}), true); // 默认 18
});

test('min + maxMajor + excludeMajors 精确表达（OpenClaw 的真实要求）', () => {
  const dep = { anyOf: [{ min: '24.16.0', maxMajor: 24 }, { min: '26.1.0' }] };
  const sat = (s) => nodeSatisfied(parseVersion(s), dep);
  assert.equal(sat('v24.15.0'), false, '24.15 不够新');
  assert.equal(sat('v24.16.0'), true);
  assert.equal(sat('v24.19.0'), true);
  assert.equal(sat('v25.3.0'), false, '25 不是 LTS 线，OpenClaw 不支持');
  assert.equal(sat('v26.0.0'), false, '26.0 也不支持');
  assert.equal(sat('v26.1.0'), true);
  assert.equal(sat('v26.15.0'), true);
  assert.equal(nodeSatisfied(null, dep), false, '没装 Node 自然不满足');
});

test('excludeMajors 单独使用', () => {
  assert.equal(nodeSatisfied(parseVersion('v25.0.0'), { minVersion: 20, excludeMajors: [25] }), false);
  assert.equal(nodeSatisfied(parseVersion('v24.0.0'), { minVersion: 20, excludeMajors: [25] }), true);
});

// 2026-12 的 nodejs.org/dist/index.json 真实形态：最前面是预发布版，LTS 是 26 线
const realIndex = [
  { version: 'v27.0.0-alpha.0.3.0', lts: false, date: '2026-12-09' },
  { version: 'v27.0.0-alpha.0.2.0', lts: false, date: '2026-11-25' },
  { version: 'v26.15.0', lts: 'Lithium', date: '2026-12-07' },
  { version: 'v26.14.0', lts: 'Lithium', date: '2026-11-30' },
  { version: 'v26.12.1', lts: false, date: '2026-10-21' },
  { version: 'v24.19.0', lts: 'Kod', date: '2026-10-01' },
];

test('pickLts 取最新 LTS，跳过预发布和 Current', () => {
  assert.equal(pickLts(realIndex), 'v26.15.0');
  assert.equal(pickLts([{ version: 'v25.0.0', lts: false }, { version: 'v24.1.0', lts: 'Kod' }]), 'v24.1.0');
});

test('pickLts 没有 LTS 时返回 null 而不是乱选', () => {
  assert.equal(pickLts([{ version: 'v27.0.0', lts: false }]), null);
  assert.equal(pickLts([]), null);
  assert.equal(pickLts(null), null);
});

test('isNewer：已装版本比最新版旧才算有更新', () => {
  assert.equal(isNewer('2.1.328 (Claude Code)', '2.1.347'), true);
  assert.equal(isNewer('0.70.0', '0.73.0'), true);
  assert.equal(isNewer('OpenClaw 2026.7.1-2 (0790d9f)', '2026.12.12'), true);
  assert.equal(isNewer('2.1.347', '2.1.347'), false);
  assert.equal(isNewer('2.2.0', '2.1.347'), false);
  assert.equal(isNewer('0.5.19\n', '0.5.19'), false);
  // 解析不出版本号（输出被截断、乱码）时宁可不提示更新
  assert.equal(isNewer('not recognized', '1.0.0'), false);
  assert.equal(isNewer('1.0.0', ''), false);
  assert.equal(isNewer(null, '1.0.0'), false);
});

test('npmSupportsAllowScripts：11.16 起支持', () => {
  assert.equal(npmSupportsAllowScripts('10.9.2'), false);
  assert.equal(npmSupportsAllowScripts('11.15.0'), false);
  assert.equal(npmSupportsAllowScripts('11.16.0'), true);
  assert.equal(npmSupportsAllowScripts('11.17.0'), true);
  assert.equal(npmSupportsAllowScripts('12.2.3'), true);
  assert.equal(npmSupportsAllowScripts(''), false);
  assert.equal(npmSupportsAllowScripts(undefined), false);
});
