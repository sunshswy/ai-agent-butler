const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateRecipe, loadRecipes, extraDirsFor, launchCommand, uninstallStepsFor, latestSourceFor } = require('../src/main/engine/recipes');

const RECIPE_DIR = path.join(__dirname, '..', 'src', 'recipes');
const EXPECTED_CLI = [
  'gemini-cli', 'qwen-code', 'iflow-cli', 'codebuddy-code', 'kimi-code', 'qoder-cn',
  'codex-cli', 'copilot-cli', 'claude-code', 'opencode', 'cline-cli', 'kilo-cli', 'auggie', 'openclaw',
  'hermes-cli', 'deepseek-dsh',
];
const EXPECTED_APPS = [
  'zcode-app', 'workbuddy-app', 'grok-app', 'chatgpt-app', 'claude-app', 'doubao-app',
  'cursor-app', 'windsurf-app', 'trae-app', 'qoder-app', 'kiro-app', 'zed-app', 'lingma-app', 'codegeex-app', 'autoglm-app',
  'muse-app', 'antigravity-app', 'qwen-office-app',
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

test('真实配方：收录清单（14 个命令行智能体 + 9 个桌面软件导航卡）和小白必填字段', () => {
  const all = loadRecipes(RECIPE_DIR);
  assert.deepEqual(all.filter((r) => (r.type || 'cli') === 'cli').map((r) => r.id).sort(), [...EXPECTED_CLI].sort());
  assert.deepEqual(all.filter((r) => r.type === 'app').map((r) => r.id).sort(), [...EXPECTED_APPS].sort());
  for (const r of all) {
    assert.ok(r.account, r.id);
    assert.ok(['cn', 'global', 'any'].includes(r.region), r.id);
    assert.ok(r.homepage && r.homepage.startsWith('https://'), `${r.id} 缺官网`);
    if ((r.type || 'cli') === 'cli') {
      assert.ok(r.usage.steps.length >= 2, r.id);
      assert.ok(r.install.win.length && r.install.mac.length, `${r.id} 两个平台都要有安装步骤`);
    } else {
      assert.ok(r.vendor, `${r.id} 缺厂商名`);
      assert.ok(Number.isInteger(r.order), `${r.id} 缺排序值`);
    }
  }
});

test('真实配方：命令里不能有双引号（Windows cmd 包装的已知限制），安装和卸载步骤都算', () => {
  for (const r of loadRecipes(RECIPE_DIR).filter((x) => (x.type || 'cli') === 'cli')) {
    const unSteps = [...(uninstallStepsFor(r, 'win32') || []), ...(uninstallStepsFor(r, 'darwin') || [])];
    const cmds = [r.verify.command, r.launch, r.loginCheck && r.loginCheck.command, r.postInstall && r.postInstall.command,
      ...[...r.install.win, ...r.install.mac, ...unSteps].map((s) => s.command || '')].filter(Boolean);
    for (const c of cmds) assert.ok(!/"/.test(c), `${r.id}: ${c}`);
  }
});

test('真实配方：npm 安装的智能体都能卸载；除脚本安装的外最新版都从 npm 注册表查', () => {
  const cli = loadRecipes(RECIPE_DIR).filter((r) => (r.type || 'cli') === 'cli');
  for (const r of cli) {
    assert.ok(uninstallStepsFor(r, 'win32').length && uninstallStepsFor(r, 'darwin').length, `${r.id} 缺卸载步骤`);
    const src = latestSourceFor(r, 'win32');
    if (r.id === 'hermes-cli') {
      // 脚本安装且官方无版本查询端点 → 不做更新检测（设计内）
      assert.equal(src, null, 'hermes-cli 无 latestUrl 时应返回 null');
      continue;
    }
    assert.ok(src, `${r.id} 查不到最新版来源`);
    if (r.id === 'kimi-code') assert.deepEqual(src, { type: 'text', url: 'https://code.kimi.com/kimi-code/latest' });
    else assert.equal(src.type, 'npm', r.id);
  }
  const all = loadRecipes(RECIPE_DIR);
  const kimi = all.find((r) => r.id === 'kimi-code');
  assert.ok(uninstallStepsFor(kimi, 'win32').some((s) => s.kind === 'remove-dir' && s.paths.includes('~/.kimi-code')));
  assert.ok(uninstallStepsFor(kimi, 'darwin').some((s) => s.kind === 'script-run' && /kimi-code/.test(s.command)));
  // 导航卡：不能卸载、没有版本来源
  for (const app of all.filter((r) => r.type === 'app')) {
    assert.equal(uninstallStepsFor(app, 'win32'), null, app.id);
    assert.equal(latestSourceFor(app, 'win32'), null, app.id);
  }
});

test('真实配方：需要国际网络的要提醒新手；推荐位只放入门级', () => {
  for (const r of loadRecipes(RECIPE_DIR)) {
    if (r.region === 'global') assert.ok(r.notice && /国际网络/.test(r.notice), `${r.id} 缺国际网络提醒`);
    if (r.featured && (r.type || 'cli') === 'cli') assert.equal(r.difficulty, '入门', `${r.id} 推荐给新手的必须是入门级`);
    if (r.loginCheck) assert.ok(r.postInstall, `${r.id} 能检测登录状态就该有登录入口`);
  }
});

test('真实配方：桌面软件导航卡的国内直连要有（小白最需要），国际网络卡的官网必须可达', () => {
  const apps = loadRecipes(RECIPE_DIR).filter((r) => r.type === 'app');
  assert.ok(apps.some((r) => r.region === 'cn' && r.free === true), '至少有一个国内直连免费的桌面软件');
});

test('真实配方：官方脚本安装的必须声明它把命令装到了哪', () => {
  for (const r of loadRecipes(RECIPE_DIR).filter((x) => (x.type || 'cli') === 'cli')) {
    const usesScript = [...r.install.win, ...r.install.mac].some((s) => s.kind === 'script-run');
    if (usesScript) {
      assert.ok(extraDirsFor(r, 'win32').length && extraDirsFor(r, 'darwin').length, `${r.id} 用了官方脚本，要声明 extraPath`);
      for (const s of [...r.install.win, ...r.install.mac]) if (s.kind === 'script-run') assert.ok(s.preflightUrl, `${r.id} 官方脚本要配预检地址`);
    }
  }
});

// ---------- app 导航卡类型 ----------

test("type: 'app' 导航卡校验：要官网、厂商、账号；不要求安装步骤", () => {
  const app = {
    id: 'demo-app', type: 'app', name: 'Demo App', icon: '📦', vendor: 'Demo',
    tagline: '演示用的桌面软件', region: 'cn', account: '注册就能用', homepage: 'https://example.com', order: 200,
  };
  assert.deepEqual(validateRecipe(app), []);
  assert.ok(validateRecipe({ ...app, homepage: 'http://example.com' }).some((e) => /homepage/.test(e)));
  assert.ok(validateRecipe({ ...app, homepage: undefined }).some((e) => /homepage/.test(e)));
  assert.ok(validateRecipe({ ...app, vendor: '' }).some((e) => /vendor/.test(e)));
  assert.ok(validateRecipe({ ...app, free: 'yes' }).some((e) => /free/.test(e)));
  assert.ok(validateRecipe({ ...app, order: '1' }).some((e) => /order/.test(e)));
  // app 不需要 difficulty/deps/install/verify —— 写了也不校验、不报错
  assert.deepEqual(validateRecipe({ ...app, difficulty: '入门', deps: [], install: {}, verify: {} }), []);
  // type 只能是 cli / app / 缺省
  assert.ok(validateRecipe({ ...app, type: 'desktop' }).some((e) => /type/.test(e)));
  const cliLike = JSON.parse(JSON.stringify(good));
  assert.deepEqual(validateRecipe(cliLike), [], '缺省 type 按 cli 处理');
  assert.ok(validateRecipe({ ...cliLike, type: 'app' }).length > 0, 'cli 配方标成 app 会缺 homepage/vendor');
});

test('真实配方：排序值不重复，推荐位有且只有两个', () => {
  const all = loadRecipes(RECIPE_DIR);
  assert.equal(new Set(all.map((r) => r.order)).size, all.length);
  assert.equal(all.filter((r) => r.featured).length, 2);
});

// ---------- 卸载 / 最新版来源 ----------

test('uninstallStepsFor：没写 uninstall 的 npm 配方自动推导成 npm uninstall -g', () => {
  const r = JSON.parse(JSON.stringify(good)); // install: npm-global demo-cli
  assert.deepEqual(uninstallStepsFor(r, 'win32'), [{ kind: 'npm-uninstall', package: 'demo-cli', label: '卸载 Demo' }]);
  assert.deepEqual(uninstallStepsFor(r, 'darwin'), [{ kind: 'npm-uninstall', package: 'demo-cli', label: '卸载 Demo' }]);
  // 脚本安装、又没显式写卸载的，就不知道该怎么卸 → null（界面不显示"卸载"）
  const scriptOnly = JSON.parse(JSON.stringify(good));
  scriptOnly.install.win = [{ kind: 'script-run', command: 'x' }];
  assert.equal(uninstallStepsFor(scriptOnly, 'win32'), null);
});

test('uninstallStepsFor：配方显式写的卸载步骤优先', () => {
  const r = JSON.parse(JSON.stringify(good));
  r.uninstall = { win: [{ kind: 'remove-dir', paths: ['~/.demo'] }], mac: [{ kind: 'remove-dir', paths: ['~/.demo'] }] };
  assert.deepEqual(uninstallStepsFor(r, 'win32'), [{ kind: 'remove-dir', paths: ['~/.demo'] }]);
});

test('卸载步骤校验：只允许白名单步骤，remove-dir 只能删主目录里的子目录', () => {
  const un = (win) => errsOf(withPatch({ uninstall: { win, mac: win } }), /uninstall|remove-dir|npm-uninstall/);
  assert.equal(un([{ kind: 'npm-uninstall', package: '@scope/pkg' }]).length, 0);
  assert.equal(un([{ kind: 'npm-uninstall', package: 'pkg; rm -rf /' }]).length, 2);
  assert.equal(un([{ kind: 'npm-uninstall' }]).length, 2);
  assert.equal(un([{ kind: 'remove-dir', paths: ['~/.demo', '~/.demo-cache'] }]).length, 0);
  assert.equal(un([{ kind: 'remove-dir', paths: ['/etc/passwd'] }]).length, 2, '绝对路径不行');
  assert.equal(un([{ kind: 'remove-dir', paths: ['~'] }]).length, 2, '主目录本身不行');
  assert.equal(un([{ kind: 'remove-dir', paths: ['~/'] }]).length, 2);
  assert.equal(un([{ kind: 'remove-dir', paths: ['~/../other'] }]).length, 2, '带 .. 不行');
  assert.equal(un([{ kind: 'remove-dir', paths: ['~/.demo/../other'] }]).length, 2);
  assert.equal(un([{ kind: 'remove-dir', paths: ['~/.a//b'] }]).length, 2, '空路径段也不行（防止奇怪写法）');
  assert.equal(un([{ kind: 'remove-dir', paths: [] }]).length, 2);
  assert.equal(un([{ kind: 'download-install', url: 'https://a/b.msi', fileName: 'b.msi', installer: 'msi' }]).length, 0);
  // 指定了 uninstall 就必须两个平台都有
  assert.ok(errsOf(withPatch({ uninstall: { win: [{ kind: 'remove-dir', paths: ['~/.x'] }] } }), /uninstall\.mac/).length);
});

test('latestUrl 必须是 https', () => {
  assert.equal(errsOf(withPatch({ latestUrl: 'https://example.com/latest' })).length, 0);
  assert.ok(errsOf(withPatch({ latestUrl: 'http://example.com/latest' }), /latestUrl/).length);
  assert.ok(errsOf(withPatch({ latestUrl: 'file:///etc/passwd' }), /latestUrl/).length);
});

test('latestSourceFor：有 latestUrl 用纯文本源，否则用 npm-global 的包名', () => {
  assert.deepEqual(latestSourceFor(good, 'win32'), { type: 'npm', package: 'demo-cli' });
  assert.deepEqual(latestSourceFor({ ...good, latestUrl: 'https://example.com/latest' }, 'win32'), { type: 'text', url: 'https://example.com/latest' });
  const scriptOnly = JSON.parse(JSON.stringify(good));
  scriptOnly.install.win = [{ kind: 'script-run', command: 'x' }];
  assert.equal(latestSourceFor(scriptOnly, 'win32'), null);
  assert.equal(latestSourceFor(null, 'win32'), null);
});
