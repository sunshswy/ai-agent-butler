const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildOpenArgs } = require('../src/main/engine/terminal');
const { createLogger } = require('../src/main/engine/logger');

test('win32 构造 start cmd /k 参数', () => {
  const { exe, args } = buildOpenArgs('win32', 'claude');
  assert.equal(exe, 'cmd.exe');
  assert.ok(args.includes('/k'));
  assert.ok(args.includes('claude'));
});

test('darwin 生成可执行的 .command 文件', () => {
  const { exe, args, cleanup } = buildOpenArgs('darwin', 'gemini', os.tmpdir());
  assert.equal(exe, 'open');
  const file = args[0];
  assert.ok(fs.existsSync(file));
  const content = fs.readFileSync(file, 'utf8');
  assert.ok(content.startsWith('#!'));
  assert.ok(content.includes('gemini'));
  assert.equal(path.dirname(file), os.tmpdir());
  fs.rmSync(file, { force: true });
  assert.ok(cleanup === file);
});

test('logger 落盘并记录 lastFile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-log-'));
  const l = createLogger(dir, 'test-agent');
  l.log('第一行');
  l.log('第二行');
  const content = fs.readFileSync(l.file, 'utf8');
  assert.ok(content.includes('第一行') && content.includes('第二行'));
  assert.ok(content.includes('[2'), '带时间戳前缀');
  assert.equal(createLogger.lastFile('test-agent'), l.file);
  assert.equal(createLogger.lastFile('never'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
