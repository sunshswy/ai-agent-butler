const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { validateRecipe, loadRecipes, NPM_NAME_RE } = require('../src/main/engine/recipes');

const good = {
  id: 'x', name: 'X', tagline: 't', difficulty: '入门', deps: [],
  install: {
    win: [{ kind: 'npm-global', package: 'a-b' }],
    mac: [{ kind: 'npm-global', package: 'a-b' }],
  },
  verify: { command: 'x --version', expectExit: 0 },
};

test('合法配方通过校验', () => assert.deepEqual(validateRecipe(good), []));

test('未知 kind 被拒绝', () => {
  const r = JSON.parse(JSON.stringify(good));
  r.install.win[0].kind = 'rm-rf';
  assert.ok(validateRecipe(r).some((e) => e.includes('kind')));
});

test('http（非 https）URL 被拒绝', () => {
  const r = JSON.parse(JSON.stringify(good));
  r.install.win[0] = { kind: 'download-install', url: 'http://evil.com/a.msi', fileName: 'a.msi' };
  assert.ok(validateRecipe(r).some((e) => e.includes('https')));
});

test('缺 verify.command 被拒绝', () => {
  const r = JSON.parse(JSON.stringify(good));
  delete r.verify;
  assert.ok(validateRecipe(r).length > 0);
});

test('npm 包名非法被拒绝（防 cmd 注入）', () => {
  assert.ok(!NPM_NAME_RE.test('a-b; calc'));
  assert.ok(!NPM_NAME_RE.test('a b'));
  assert.ok(NPM_NAME_RE.test('@google/gemini-cli'));
  const r = JSON.parse(JSON.stringify(good));
  r.install.win[0].package = 'pkg && calc';
  assert.ok(validateRecipe(r).some((e) => e.includes('npm 包名')));
});

test('difficulty 只允许 入门/进阶', () => {
  const r = JSON.parse(JSON.stringify(good));
  r.difficulty = '地狱';
  assert.ok(validateRecipe(r).length > 0);
});

test('loadRecipes 能加载 5 个真实配方且全部合法', () => {
  const list = loadRecipes(path.join(__dirname, '..', 'src', 'recipes'));
  assert.equal(list.length, 5);
  const ids = list.map((r) => r.id);
  for (const expect of ['claude-code', 'gemini-cli', 'qwen-code', 'codex-cli', 'openclaw']) {
    assert.ok(ids.includes(expect), `缺配方 ${expect}`);
  }
});
