const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/shared/catalog');

const agent = (over) => ({
  id: 'x', name: 'X', vendor: '', tagline: '', account: '', region: 'any', free: null,
  difficulty: '进阶', status: 'not_installed', login: 'unknown', ...over,
});

const list = [
  agent({ id: 'qwen', name: 'Qwen Code', vendor: '阿里', difficulty: '入门', region: 'cn', free: true, featured: true }),
  agent({ id: 'gemini', name: 'Gemini CLI', vendor: 'Google', difficulty: '入门', region: 'global', free: true, featured: true }),
  agent({ id: 'codex', name: 'Codex CLI', vendor: 'OpenAI', region: 'global', free: false }),
  agent({ id: 'claw', name: 'OpenClaw', region: 'any', status: 'ready', order: 5 }),
];

test('筛选：国内直连只留 cn', () => {
  assert.deepEqual(C.filterAgents(list, { chip: 'cn' }).map((a) => a.id), ['qwen']);
});

test('筛选：桌面软件只留 type=app 的导航卡', () => {
  const withApp = [...list, { ...agent({ id: 'cursor-app' }), type: 'app' }];
  assert.deepEqual(C.filterAgents(withApp, { chip: 'desktop' }).map((a) => a.id), ['cursor-app']);
  assert.deepEqual(C.filterAgents(withApp, { chip: 'installed' }).map((a) => a.id), ['claw'], '导航卡不算已安装');
  assert.ok(C.CHIPS.some((c) => c.id === 'desktop'), '界面上要有桌面软件筛选按钮');
});

test('筛选：有免费额度包含 true 和 limited，不含 false 和未知', () => {
  const withLimited = [...list, agent({ id: 'droid', free: 'limited' })];
  assert.deepEqual(C.filterAgents(withLimited, { chip: 'free' }).map((a) => a.id), ['qwen', 'gemini', 'droid']);
});

test('筛选：新手入门 / 推荐 / 已安装', () => {
  assert.deepEqual(C.filterAgents(list, { chip: 'easy' }).map((a) => a.id).sort(), ['gemini', 'qwen']);
  assert.deepEqual(C.filterAgents(list, { chip: 'featured' }).map((a) => a.id).sort(), ['gemini', 'qwen']);
  assert.deepEqual(C.filterAgents(list, { chip: 'installed' }).map((a) => a.id), ['claw']);
});

test('搜索：名字、厂商、id 都能搜，不区分大小写', () => {
  assert.deepEqual(C.filterAgents(list, { q: 'CODEX' }).map((a) => a.id), ['codex']);
  assert.deepEqual(C.filterAgents(list, { q: '阿里' }).map((a) => a.id), ['qwen']);
  assert.deepEqual(C.filterAgents(list, { q: '  ' }).length, 4, '空搜索等于全部');
});

test('搜索和筛选可以叠加', () => {
  assert.deepEqual(C.filterAgents(list, { q: 'cli', chip: 'easy' }).map((a) => a.id), ['gemini']);
});

test('排序：推荐 → 入门 → 国内直连，再看 order', () => {
  const sorted = C.sortAgents([...list, agent({ id: 'kimi', name: 'Kimi Code', difficulty: '入门', region: 'cn', order: 1 })]).map((a) => a.id);
  // 得分：qwen 4+2+1=7，gemini 4+2=6，kimi 2+1=3，codex/claw 0 分 → 再按 order：claw(5) 在 codex(默认 100) 前
  assert.deepEqual(sorted, ['qwen', 'gemini', 'kimi', 'claw', 'codex']);
});

test('排序不改动原数组', () => {
  const input = [list[2], list[0]];
  C.sortAgents(input);
  assert.deepEqual(input.map((a) => a.id), ['codex', 'qwen']);
});

test('CHIPS 里的每个筛选都有对应逻辑（防止界面上出现点了没反应的按钮）', () => {
  for (const chip of C.CHIPS) assert.ok(Array.isArray(C.filterAgents(list, { chip: chip.id })), chip.id);
});

test('REGION 文案覆盖全部三种地区', () => {
  assert.deepEqual(Object.keys(C.REGION).sort(), ['any', 'cn', 'global']);
});

test('状态文案：区分已登录 / 未登录 / 未知', () => {
  assert.equal(C.statusLabel(agent({ status: 'ready', login: 'yes' })).text, '已安装 · 已登录 ✅');
  assert.equal(C.statusLabel(agent({ status: 'ready', login: 'no' })).text, '已安装 · 还没登录');
  assert.equal(C.statusLabel(agent({ status: 'ready', login: 'unknown' })).text, '已安装 ✅');
  assert.equal(C.statusLabel(agent({ status: 'installing' })).text, '安装中…');
  assert.equal(C.statusLabel(agent({ status: 'uninstalling' })).text, '卸载中…');
  assert.equal(C.statusLabel(agent({ status: 'failed' })).text, '安装失败');
  assert.equal(C.statusLabel(agent({ status: 'nope' })).text, '检测中…');
});

test('免费额度文案', () => {
  assert.equal(C.freeLabel(true).text, '有免费额度');
  assert.equal(C.freeLabel('limited').text, '有免费试用');
  assert.equal(C.freeLabel(false).text, '需要付费');
  assert.equal(C.freeLabel(null), null);
});

test('escapeHTML 防注入', () => {
  assert.equal(C.escapeHTML('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(C.escapeHTML(null), '');
});
