const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildOpenArgs, ensureWorkspace, WORKSPACE_NAME } = require('../src/main/engine/terminal');

test('Windows：start cmd /k 开一个跑完不关的窗口', () => {
  const r = buildOpenArgs('win32', 'qwen');
  assert.equal(r.exe, 'cmd.exe');
  assert.deepEqual(r.args, ['/c', 'start', 'cmd', '/k', 'qwen']);
  assert.equal(r.cleanup, null);
});

test('mac：生成临时 .command 文件，跑完保留窗口', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-term-'));
  try {
    const r = buildOpenArgs('darwin', 'gemini', tmp);
    assert.equal(r.exe, 'open');
    assert.equal(r.cleanup, r.args[0]);
    const body = fs.readFileSync(r.args[0], 'utf8');
    assert.ok(body.startsWith('#!/bin/zsh\n'));
    assert.ok(body.includes('\ngemini\nexec $SHELL\n'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('ensureWorkspace：第一次调用创建"AI练习场"，重复调用不报错', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'butler-ws-'));
  try {
    const dir = ensureWorkspace(tmp);
    assert.equal(WORKSPACE_NAME, 'AI练习场');
    assert.equal(dir, path.join(tmp, 'AI练习场'));
    assert.ok(fs.statSync(dir).isDirectory());
    assert.equal(ensureWorkspace(tmp), dir);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
