const test = require('node:test');
const assert = require('node:assert');
const { translate } = require('../src/main/engine/errors');

test('网络类报错翻译成人话', () => {
  const r = translate({ code: null, stderr: 'npm ERR! network request to https://registry failed, reason: ETIMEDOUT' });
  assert.equal(r.title, '网络连不上');
  assert.ok(r.canRetry);
});

test('ENOENT → 没找到需要的程序', () => {
  const r = translate({ code: 1, stderr: "'gemini' is not recognized as an internal or external command" });
  assert.equal(r.title, '没找到需要的程序');
});

test('EACCES → 权限不够', () => {
  assert.equal(translate({ code: 1, stderr: 'Error: EACCES: permission denied' }).title, '权限不够');
});

test('msi 用户取消 1602 → 引导点"是"', () => {
  const r = translate({ code: 1602, stderr: '' });
  assert.equal(r.title, '你取消了安装');
  assert.ok(r.detail.includes('点"是"'));
});

test('msi 3010（需重启）视为成功', () => {
  assert.equal(translate({ code: 3010, stderr: '' }), null);
});

test('E404 → 没找到安装包', () => {
  assert.equal(translate({ code: 1, stderr: 'npm ERR! 404 Not Found' }).title, '没找到这个安装包');
});

test('未知错误给通用人话且可重试', () => {
  const r = translate({ code: 42, stderr: 'weird unknown failure' });
  assert.ok(r.title.includes('问题'));
  assert.ok(r.canRetry);
  assert.ok(r.detail.includes('查看日志'));
});
