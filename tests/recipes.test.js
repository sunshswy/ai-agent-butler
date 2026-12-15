const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateRecipe, loadRecipes, extraDirsFor, launchCommand } = require('../src/main/engine/recipes');

const RECIPE_DIR = path.join(__dirname, '..', 'src', 'recipes');
const EXPECTED_IDS = [
  'gemini-cli', 'qwen-code', 'iflow-cli', 'codebuddy-code', 'kimi-code', 'qoder-cn',
  'codex-cli', 'copilot-cli', 'claude-code', 'opencode', 'cline-cli', 'kilo-cli', 'auggie', 'openclaw',
];

const good = {
  id: 'demo', name: 'Demo', tagline: '演示', difficulty: '入门', region: 'cn', account: '演示账号',
  usage: { steps: ['装完怎么用'] },
  deps: [{ type: 'node', minVersion: 22 }],
  install: {
    win: [{ kind: 'npm-global', package: 'demo-cli' }],
    mac: [{ kind: 'npm-global', package: 'demo-cli' }],
  },
  verify: { command: 'demo --version' },
};
const withPatch = (patch, fn = (r, p) => Object.assign(r, p)) => { const r = JSON.parse(JSON.stringify(good)); fn(r, patch); return r; };
const errsOf = (recipe, re) => validateRecipe(recipe).filter((e) => re.test(e));

test('合法配方没有错误', () => {
  assert.deepEqual(validateRecipe(good), []);
});

test('给小白看的字段必填：要什么账号、国内能不能用、装完怎么用', () => {
  assert.ok(errsOf(withPatch({ account: '' }), /account/).length);
  assert.ok(errsOf(withPatch(undefined, (r) => { delete r.region; }), /region/).length);
  assert.ok(errsOf(withPatch({ region: 'china' }), /region/).length);
  assert.ok(errsOf(withPatch({ region: 'cn' })).length === 0);
  for (const region of ['cn', 'global', 'any']) assert.equal(errsOf(withPatch({ region })).length, 0, region);
  assert.ok(errsOf(withPatch(undefined, (r) => { delete r.usage; }), /usage\.steps/).length);
  assert.ok(errsOf(withPatch({ usage: { steps: [] } }), /usage\.steps/).length);
  assert.ok(errsOf(withPatch({ usage: { steps: [' '] } }), /usage\.steps/).length);
  assert.ok(errsOf(withPatch({ difficulty: '简单' }), /difficulty/).length);
  assert.ok(errsOf(withPatch({ id: 'Bad ID' }), /id/).length);
});

test('deps 版本规则：min 必须是完整版本号，anyOf 递归校验', () => {
  assert.ok(errsOf(withPatch({ deps: [{ type: 'node', min: '24' }] }), /deps\[0\]\.min/).length);
  assert.equal(errsOf(withPatch({ deps: [{ type: 'node', min: '24.16.0', maxMajor: 24, excludeMajors: [25] }] })).length, 0);
  assert.ok(errsOf(withPatch({ deps: [{ type: 'node', maxMajor: '24' }] }), /maxMajor/).length);
  assert.ok(errsOf(withPatch({ deps: [{ type: 'node', excludeMajors: [25, 'x'] }] }), /excludeMajors/).length);
  assert.ok(errsOf(withPatch({ deps: [{ type: 'node', anyOf: [] }] }), /anyOf/).length);
  assert.ok(errsOf(withPatch({ deps: [{ type: 'node', anyOf: [{ min: '1' }] }] }), /anyOf\[0\]\.min/).length);
  assert.ok(errsOf(withPatch({ deps: [{ type: 'python' }] }), /只支持 node/).length);
  assert.equal(errsOf(withPatch({ deps: [] })).length, 0, '官方脚本自带运行环境时可以没有依赖');
  assert.ok(errsOf(withPatch(undefined, (r) => { delete r.deps; }), /deps/).length);
});

test('步骤安全白名单', () => {
  const step = (s) => withPatch({ install: { win: [s], mac: [s] } });
  assert.ok(errsOf(step({ kind: 'curl|sh', command: 'x' }), /kind 不合法/).length);
  assert.ok(errsOf(step({ kind: 'script-run', command: 'a\nb' }), /command/).length, '命令必须是单行');
  assert.ok(errsOf(step({ kind: 'script-run', command: 'x', preflightUrl: 'http://a/b.ps1' }), /https/).length);
  assert.ok(errsOf(step({ kind: 'script-run', command: 'x', elevate: 'yes' }), /elevate/).length);
  assert.equal(errsOf(step({ kind: 'script-run', command: 'x', preflightUrl: 'https://a/b.ps1', elevate: true })).length, 0);
  assert.ok(errsOf(step({ kind: 'npm-global', package: 'pkg; rm -rf /' }), /合法 npm 包名/).length);
  assert.ok(errsOf(step({ kind: 'npm-global' }), /package/).length);
  assert.ok(errsOf(step({ kind: 'download-install', url: 'https://a/b.msi', fileName: '../../b.msi', installer: 'msi' }), /fileName/).length);
  assert.ok(errsOf(step({ kind: 'download-install', url: 'http://a/b.msi', fileName: 'b.msi', installer: 'msi' }), /https/).length);
  assert.ok(errsOf(withPatch(undefined, (r) => { delete r.install.mac; }), /install\.mac/).length);
});

test('require 步骤必须告诉用户缺什么、怎么补（win/mac 各校验一次，所以缺了会报 2 条）', () => {
  const step = (s) => errsOf(withPatch({ install: { win: [s], mac: [s] } }), /require/);
  assert.equal(step({ kind: 'require', command: 'git --version', failTitle: '缺 Git', failDetail: '去 gitforwindows.org 装' }).length, 0);
  assert.equal(step({ kind: 'require', command: 'git --version' }).length, 2);
  assert.equal(step({ kind: 'require', command: 'git --version', failTitle: '缺 Git' }).length, 2);
  assert.equal(step({ kind: 'require', command: 'git --version', failDetail: '去装' }).length, 2);
});

test('verify / launch / 其他可选字段', () => {
  assert.ok(errsOf(withPatch({ verify: { command: 'x', outputPattern: '(' } }), /outputPattern/).length);
  assert.equal(errsOf(withPatch({ verify: { command: 'x', outputPattern: '\\d+\\.\\d+\\.\\d+' } })).length, 0);
  assert.ok(errsOf(withPatch({ launch: 'a\nb' }), /launch/).length);
  assert.ok(errsOf(withPatch({ notice: 42 }), /notice/).length);
  assert.ok(errsOf(withPatch({ postInstall: { command: 'x' } }), /postInstall/).length);
  assert.ok(errsOf(withPatch({ extraPath: { win: [1] } }), /extraPath/).length);
  assert.ok(errsOf(withPatch(undefined, (r) => { delete r.verify; }), /verify/).length);
});

test('loadRecipes：JSON 解析失败、id 重复都要在启动时炸出来', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-recipes-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), '{ not json');
    assert.throws(() => loadRecipes(dir), /JSON 解析失败/);
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(good));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ ...good, name: '另一个' }));
    assert.throws(() => loadRecipes(dir), /id 重复/);
    fs.rmSync(path.join(dir, 'b.json'));
    assert.deepEqual(loadRecipes(dir).map((r) => r.id), ['demo']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('loadRecipes：空目录是配置错误', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-recipes-'));
  try { assert.throws(() => loadRecipes(dir), /没有任何配方/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('extraDirsFor / launchCommand', () => {
  const kimi = { extraPath: { win: ['~/.kimi-code/bin'], mac: ['~/.kimi-code/bin'] } };
  assert.deepEqual(extraDirsFor(kimi, 'win32'), ['~/.kimi-code/bin']);
  assert.deepEqual(extraDirsFor(kimi, 'darwin'), ['~/.kimi-code/bin']);
  assert.deepEqual(extraDirsFor({ verify: { command: 'gemini --version' } }, 'win32'), []);
  assert.equal(launchCommand({ verify: { command: 'gemini --version' } }), 'gemini');
  assert.equal(launchCommand({ launch: 'openclaw onboard', verify: { command: 'openclaw --version' } }), 'openclaw onboard');
});

// ---------- 真实配方的内容约束 ----------

test('真实配方：收录清单和小白必填字段', () => {
  const all = loadRecipes(RECIPE_DIR);
  assert.deepEqual(all.map((r) => r.id).sort(), [...EXPECTED_IDS].sort());
  for (const r of all) {
    assert.ok(r.account && r.usage.steps.length >= 2, r.id);
    assert.ok(['cn', 'global', 'any'].includes(r.region), r.id);
    assert.ok(r.install.win.length && r.install.mac.length, `${r.id} 两个平台都要有安装步骤`);
    assert.ok(r.homepage && r.homepage.startsWith('https://'), `${r.id} 缺官网`);
  }
});

test('真实配方：命令里不能有双引号（Windows cmd 包装的已知限制）', () => {
  for (const r of loadRecipes(RECIPE_DIR)) {
    const cmds = [r.verify.command, r.launch, r.loginCheck && r.loginCheck.command, r.postInstall && r.postInstall.command,
      ...[...r.install.win, ...r.install.mac].map((s) => s.command || '')].filter(Boolean);
    for (const c of cmds) assert.ok(!/"/.test(c), `${r.id}: ${c}`);
  }
});

test('真实配方：需要国际网络的要提醒新手；推荐位只放入门级', () => {
  for (const r of loadRecipes(RECIPE_DIR)) {
    if (r.region === 'global') assert.ok(r.notice && /国际网络/.test(r.notice), `${r.id} 缺国际网络提醒`);
    if (r.featured) assert.equal(r.difficulty, '入门', `${r.id} 推荐给新手的必须是入门级`);
    if (r.loginCheck) assert.ok(r.postInstall, `${r.id} 能检测登录状态就该有登录入口`);
  }
});

test('真实配方：官方脚本安装的必须声明它把命令装到了哪', () => {
  for (const r of loadRecipes(RECIPE_DIR)) {
    const usesScript = [...r.install.win, ...r.install.mac].some((s) => s.kind === 'script-run');
    if (usesScript) {
      assert.ok(extraDirsFor(r, 'win32').length && extraDirsFor(r, 'darwin').length, `${r.id} 用了官方脚本，要声明 extraPath`);
      for (const s of [...r.install.win, ...r.install.mac]) if (s.kind === 'script-run') assert.ok(s.preflightUrl, `${r.id} 官方脚本要配预检地址`);
    }
  }
});

test('真实配方：排序值不重复，推荐位有且只有两个', () => {
  const all = loadRecipes(RECIPE_DIR);
  assert.equal(new Set(all.map((r) => r.order)).size, all.length);
  assert.equal(all.filter((r) => r.featured).length, 2);
});
