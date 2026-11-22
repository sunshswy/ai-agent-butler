// 安装完成后拉起终端，让用户在里面完成登录（如 claude / gemini）。
// Windows: `start cmd /k <命令>` 开一个跑完不关的窗口；
// macOS: 生成临时 .command 文件再 open，Terminal 会执行它并保留窗口。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function buildOpenArgs(platform, command, tmpDir = os.tmpdir()) {
  if (platform === 'win32') {
    return { exe: 'cmd.exe', args: ['/c', 'start', 'cmd', '/k', command], cleanup: null };
  }
  const file = path.join(tmpDir, `butler-open-${Date.now()}.command`);
  fs.writeFileSync(file, `#!/bin/zsh\n${command}\nexec $SHELL\n`, { mode: 0o755 });
  return { exe: 'open', args: [file], cleanup: file };
}

function openTerminal(platform, command) {
  const { exe, args } = buildOpenArgs(platform, command);
  const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

module.exports = { buildOpenArgs, openTerminal };
