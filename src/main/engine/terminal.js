// 安装完成后拉起终端："打开使用"（在练习文件夹里运行智能体）和"登录"都走这里。
// Windows: `start cmd /k <命令>` 开一个跑完不关的窗口；
// macOS: 生成临时 .command 文件再 open，Terminal 会执行它并保留窗口。
// 注意：必须用 buildEnv 增强 PATH，否则刚装的命令在新终端里找不到
// （Electron 主进程的 PATH 是启动时的旧值，官方脚本写进用户 PATH 的目录也还没生效）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { buildEnv } = require('./runner');

const WORKSPACE_NAME = 'AI练习场';

// 智能体在"当前文件夹"里干活。直接在桌面/主目录打开，它能看到的东西太多；
// 给它一个专门的空文件夹最安全，第一次点"打开使用"时自动创建。
function ensureWorkspace(documentsDir) {
  const dir = path.join(documentsDir || os.homedir(), WORKSPACE_NAME);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function buildOpenArgs(platform, command, tmpDir = os.tmpdir()) {
  if (platform === 'win32') {
    return { exe: 'cmd.exe', args: ['/c', 'start', 'cmd', '/k', command], cleanup: null };
  }
  const file = path.join(tmpDir, `butler-open-${Date.now()}.command`);
  fs.writeFileSync(file, `#!/bin/zsh\n${command}\nexec $SHELL\n`, { mode: 0o755 });
  return { exe: 'open', args: [file], cleanup: file };
}

function openTerminal(platform, command, { cwd, extraDirs = [], tmpDir } = {}) {
  const { exe, args } = buildOpenArgs(platform, command, tmpDir);
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', env: buildEnv(platform, extraDirs), cwd: cwd || os.homedir() });
  child.unref();
  return child;
}

module.exports = { buildOpenArgs, openTerminal, ensureWorkspace, WORKSPACE_NAME };
