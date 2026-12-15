const test = require('node:test');
const assert = require('node:assert');
const { translate, RULES } = require('../src/main/engine/errors');

const t = (stderr, over = {}) => translate({ code: 1, stderr, ...over });

test('网络类报错翻译成人话', () => {
  for (const s of ['npm error code ETIMEDOUT', 'getaddrinfo ENOTFOUND example.com', 'socket hang up']) assert.equal(t(s).title, '网络连不上', s);
});

test('Chromium 联网层的报错（预检、下载走的 net.fetch）也要翻译成网络连不上', () => {
  for (const s of ['net::ERR_NAME_NOT_RESOLVED', 'net::ERR_CONNECTION_TIMED_OUT', 'TimeoutError: The operation was aborted due to timeout', 'net::ERR_INTERNET_DISCONNECTED']) {
    assert.equal(t(s).title, '网络连不上', s);
  }
});

test('没有退出码的失败不能说"退出码 null"', () => {
  const r = translate({ code: null, stderr: 'some weird thing' });
  assert.equal(r.title, '安装出了点问题');
  assert.ok(!/null/.test(r.detail), r.detail);
  assert.ok(r.detail.includes('中途停下'));
});

test('镜像缺包（404）单独提示', () => {
  for (const s of ['npm error code E404', 'npm error 404 Not Found', 'npm error 404 Not Found - GET https://x/y']) assert.equal(t(s).title, '没找到这个安装包', s);
});

test('权限/占用：Windows 文案提到授权窗口，mac 不提', () => {
  assert.equal(t('EACCES: permission denied').title, '权限不够或文件被占用');
  assert.ok(t('EACCES: permission denied').detail.includes('授权窗口'));
  const mac = translate({ code: 1, stderr: 'EPERM: operation not permitted', platform: 'darwin' });
  assert.equal(mac.title, '权限不够或文件被占用');
  assert.ok(!mac.detail.includes('授权窗口'));
  assert.ok(mac.detail.includes('重启'));
});

test('用户在授权弹窗点了否', () => {
  assert.equal(t('msiexec returned 1602').title, '你取消了安装');
});

test('对方服务器 5xx', () => {
  for (const s of ['HTTP_503', 'HTTP_502 Bad Gateway', '504 Gateway Time-out']) assert.equal(t(s).title, '对方服务器暂时出问题', s);
});

test('证书被拦截', () => {
  for (const s of ['unable to verify the first certificate', 'self signed certificate in certificate chain', 'CERT_HAS_EXPIRED']) assert.equal(t(s).title, '安全连接被拦截', s);
});

test('磁盘空间不够', () => {
  assert.equal(t('ENOSPC: no space left on device').title, '磁盘空间不够了');
});

test('没找到程序', () => {
  for (const s of ['spawn node ENOENT', "'foo' is not recognized as an internal or external command", '不是内部或外部命令，也不是可运行的程序']) assert.equal(t(s).title, '没找到需要的程序', s);
});

test('未知错误：带上退出码，仍然可以重试', () => {
  const r = t('weird failure', { code: 4242 });
  assert.equal(r.title, '安装出了点问题');
  assert.ok(r.detail.includes('4242'));
  assert.equal(r.canRetry, true);
});

test('3010（装完需要重启）不算失败', () => {
  assert.equal(translate({ code: 3010, stderr: 'anything' }), null);
});

test('每条规则都有标题、说明和是否可重试', () => {
  for (const r of RULES) {
    assert.ok(r.title, r.key);
    assert.equal(typeof r.canRetry, 'boolean', r.key);
    if (typeof r.detail === 'string') assert.ok(r.detail, r.key);
    else assert.ok(r.detail.win && r.detail.mac, r.key);
  }
});
