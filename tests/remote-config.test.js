const test = require('node:test');
const assert = require('node:assert');
const { parseNotice, parseAppUpdate } = require('../src/main/engine/remote-config');

const goodNotice = {
  id: 'launch-2027', enabled: true, kind: 'info', title: '新的一年', text: '管家祝你好运', url: 'https://example.com', button: '看看',
};

test('合法公告解析成功，字段被裁剪干净', () => {
  assert.deepEqual(parseNotice(JSON.stringify(goodNotice)), {
    id: 'launch-2027', enabled: true, kind: 'info', title: '新的一年', text: '管家祝你好运', url: 'https://example.com', button: '看看', imageUrl: null,
  });
  const r = parseNotice(JSON.stringify({ ...goodNotice, button: undefined }));
  assert.equal(r.button, '查看', '有链接没按钮文案时默认"查看"');
  const noUrl = parseNotice(JSON.stringify({ ...goodNotice, url: undefined, button: undefined }));
  assert.deepEqual(noUrl, { id: 'launch-2027', enabled: true, kind: 'info', title: '新的一年', text: '管家祝你好运', url: null, button: null, imageUrl: null });
});

test('公告整体拒绝：JSON 坏 / enabled 不是 true / kind 未知 / 标题正文为空或超长 / url 非 https / 字段类型错', () => {
  const bads = [
    'not json',
    '[]',
    JSON.stringify({ ...goodNotice, enabled: false }),
    JSON.stringify({ ...goodNotice, enabled: undefined }),
    JSON.stringify({ ...goodNotice, kind: 'ad' }),
    JSON.stringify({ ...goodNotice, title: '   ' }),
    JSON.stringify({ ...goodNotice, title: 'x'.repeat(61) }),
    JSON.stringify({ ...goodNotice, text: '' }),
    JSON.stringify({ ...goodNotice, text: 'x'.repeat(201) }),
    JSON.stringify({ ...goodNotice, url: 'http://example.com' }),
    JSON.stringify({ ...goodNotice, url: 'javascript:alert(1)' }),
    JSON.stringify({ ...goodNotice, button: '这个按钮文案太长超过了十二个字' }),
    JSON.stringify({ ...goodNotice, id: '' }),
    JSON.stringify({ ...goodNotice, title: 123 }),
  ];
  for (const b of bads) assert.equal(parseNotice(b), null, String(b).slice(0, 60));
});

test('推广位（promo）是合法类型，界面会显示"推广"角标', () => {
  const r = parseNotice(JSON.stringify({ ...goodNotice, kind: 'promo', title: '限时活动', id: 'ad-1' }));
  assert.ok(r);
  assert.equal(r.kind, 'promo');
});

test('imageUrl：合法 https 图片地址透传；http/非字符串拒绝', () => {
  const withImg = parseNotice(JSON.stringify({ ...goodNotice, imageUrl: 'https://ai.example.com/poster.png' }));
  assert.equal(withImg.imageUrl, 'https://ai.example.com/poster.png');
  assert.equal(parseNotice(JSON.stringify({ ...goodNotice, imageUrl: 'http://ai.example.com/p.png' })), null);
  assert.equal(parseNotice(JSON.stringify({ ...goodNotice, imageUrl: 123 })), null);
  const noImg = parseNotice(JSON.stringify(goodNotice));
  assert.equal(noImg.imageUrl, null, '没写 imageUrl 就是 null');
});

test('自更新：本地版本旧才提示，相同/更旧/格式不对都不提示', () => {
  const payload = JSON.stringify({ version: '0.6.0', url: 'https://dl.example.com/app.exe', notes: '修复了若干问题' });
  assert.deepEqual(parseAppUpdate(payload, '0.5.0'), { version: '0.6.0', url: 'https://dl.example.com/app.exe', notes: '修复了若干问题' });
  for (const local of ['0.6.0', '0.7.0', '', 'dev', 'not-a-version']) {
    assert.equal(parseAppUpdate(payload, local), null, local);
  }
});

test('自更新整体拒绝：JSON 坏 / 版本号带前缀或后缀 / url 非 https / notes 超长 / 类型错', () => {
  const bads = [
    'not json',
    '[]',
    JSON.stringify({ version: 'v0.6.0', url: 'https://x/a.exe' }),
    JSON.stringify({ version: '0.6.0-beta', url: 'https://x/a.exe' }),
    JSON.stringify({ version: '0.6.0', url: 'http://x/a.exe' }),
    JSON.stringify({ version: '0.6.0', url: 'ftp://x/a.exe' }),
    JSON.stringify({ version: '0.6.0', url: 'https://x/a.exe', notes: 'x'.repeat(301) }),
    JSON.stringify({ version: 6, url: 'https://x/a.exe' }),
    JSON.stringify({ url: 'https://x/a.exe' }),
  ];
  for (const b of bads) assert.equal(parseAppUpdate(b, '0.5.0'), null, String(b).slice(0, 60));
});
