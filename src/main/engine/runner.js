// 命令执行封装。
// 关键坑：新版 Node 在 Windows 上禁止 spawn 直接运行 .cmd/.bat（CVE-2024-27980 修复），
// 而 npm / gemini / claude 等在 Windows 上都是 .cmd 垫片。
// 所以 Windows 默认走 `cmd.exe /d /s /c` 包装（cmd 会按 PATHEXT 解析 .cmd）；
// 真正的 exe（msiexec / powershell / open）用 raw:true 直连，避免引号转义问题。
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

// 刚装完 Node 本进程 PATH 刷新不了，用已知安装目录兜底
function knownDirs(platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') {
    return ['C:\\Program Files\\nodejs', path.join(home, 'AppData', 'Roaming', 'npm')];
  }
  // 显式 POSIX 拼接：本函数在 Windows 上也会被测试调用，path.join 会变成反斜杠
  return ['/usr/local/bin', '/opt/homebrew/bin', `${home}/.local/bin`, `${home}/.npm-global/bin`];
}

function buildEnv(platform = process.platform) {
  const env = { ...process.env };
  const cur = env.PATH || (platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin:/bin');
  const sep = platform === 'win32' ? ';' : ':';
  env.PATH = [cur, ...knownDirs(platform)].join(sep);
  return env;
}

// cmd /s /c 模式下手工拼串：含空格或 cmd 特殊字符（>|&^()%!）的参数一律加引号，
// 否则 cmd 会把 setTimeout(()=>{}) 里的 > 解析成重定向
function quoteJoin(command, args) {
  const q = (s) => (/[\s<>&|"^%!()]/.test(s) ? `"${s}"` : s);
  return [command, ...args].map(q).join(' ');
}

function runCommand(command, args = [], { timeoutMs = 600000, cwd, onOutput, env, raw = false, platform = process.platform } = {}) {
  return new Promise((resolve) => {
    let exe = command, finalArgs = args;
    if (platform === 'win32' && !raw) {
      exe = 'cmd.exe';
      finalArgs = ['/d', '/s', '/c', quoteJoin(command, args)];
    }
    const child = spawn(exe, finalArgs, {
      env: env || buildEnv(platform), cwd, windowsHide: true,
      // 关键：node 的 spawn 会给含空格参数自动重新加引号，把手工拼好的 cmd 字符串再包一层会解析错乱。
      // 引号由 quoteJoin 全权负责，这里必须逐字传参。
      windowsVerbatimArguments: platform === 'win32' && !raw,
    });
    let stdout = '', stderr = '', done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { child.kill(); finish({ code: null, stdout, stderr, timedOut: true }); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; if (onOutput) onOutput('out', d.toString()); });
    child.stderr.on('data', (d) => { stderr += d; if (onOutput) onOutput('err', d.toString()); });
    child.on('error', (err) => finish({ code: null, stdout, stderr: stderr + err.message, timedOut: false, spawnError: err.code }));
    child.on('close', (code) => finish({ code, stdout, stderr, timedOut: false }));
  });
}

module.exports = { runCommand, buildEnv, knownDirs, quoteJoin };
