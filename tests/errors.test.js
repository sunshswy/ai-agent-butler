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

test('中文 cmd 报错与 9009 退出码也能识别（GBK 解码后）', () => {
  const r1 = translate({ code: 1, stderr: "'gemini' 不是内部或外部命令，也不是可运行的程序或批处理文件。" });
  assert.equal(r1.title, '没找到需要的程序');
  assert.equal(translate({ code: 9009, stderr: '' }).title, '没找到需要的程序');
});

test('权限错误按平台给人话（mac 不提"授权弹窗"）', () => {
  const win = translate({ code: 1, stderr: 'EACCES: permission denied', platform: 'win32' });
  assert.equal(win.title, '权限不够或文件被占用');
  const mac = translate({ code: 1, stderr: 'EACCES: permission denied', platform: 'darwin' });
  assert.ok(!mac.detail.includes('授权窗口'), 'mac 没有 UAC 弹窗机制，文案不能撒谎');
});

test('EACCES → 权限不够或文件被占用', () => {
  assert.equal(translate({ code: 1, stderr: 'Error: EACCES: permission denied' }).title, '权限不够或文件被占用');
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
