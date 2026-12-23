const test = require('node:test');
const assert = require('node:assert');
const { parseRemoteCatalog } = require('../src/main/engine/catalog-remote');

const cliRecipe = {
  id: 'demo', name: 'Demo', tagline: '演示', difficulty: '入门', region: 'cn', account: '演示账号',
  usage: { steps: ['第一步', '第二步'] },
  deps: [{ type: 'node', minVersion: 22 }],
  install: { win: [{ kind: 'npm-global', package: 'demo-cli' }], mac: [{ kind: 'npm-global', package: 'demo-cli' }] },
  verify: { command: 'demo --version' },
};
const appRecipe = {
  id: 'demo-app', type: 'app', name: 'Demo App', vendor: 'Demo', tagline: '演示桌面软件',
  region: 'cn', account: '注册就能用', homepage: 'https://example.com', order: 200,
};
const payload = (over = {}) => JSON.stringify({ version: '2026-12-23', recipes: [cliRecipe], apps: [appRecipe], ...over });

test('合法远程目录：解析成功、类型补齐', () => {
  const r = parseRemoteCatalog(payload());
  assert.ok(r);
  assert.equal(r.version, '2026-12-23');
  assert.equal(r.recipes[0].type, 'cli');
  assert.equal(r.apps[0].type, 'app');
});

test('apps 里没写 type 也强制成 app；recipes 没写 type 默认 cli', () => {
  const noType = payload({ apps: [{ ...appRecipe, type: undefined }] });
  const r = parseRemoteCatalog(noType);
  assert.equal(r.apps[0].type, 'app');
});

test('整体拒绝：JSON 坏、缺 version、两个列表都空、id 重复、配方不合法', () => {
  for (const bad of [
    'not json',
    JSON.stringify({ recipes: [cliRecipe] }),
    payload({ version: '  ' }),
    payload({ recipes: [], apps: [] }),
    payload({ recipes: [cliRecipe, cliRecipe], apps: [] }),
    payload({ recipes: [{ ...cliRecipe, verify: undefined }], apps: [] }),
    payload({ apps: [{ ...appRecipe, homepage: 'http://example.com' }] }),
    payload({ apps: 'not-an-array' }),
    '[]',
    'null',
    '42',
  ]) {
    assert.equal(parseRemoteCatalog(bad), null, String(bad).slice(0, 60));
  }
});

test('payload 顶层不是对象（数组/字符串/数字）也要拒绝', () => {
  assert.equal(parseRemoteCatalog(payload({ version: 1 })), null);
});
