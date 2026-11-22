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
    return [
      'C:\\Program Files\\nodejs',
      path.join(home, 'AppData', 'Roaming', 'npm'),
      path.join(home, '.local', 'bin'), // claude 官方原生安装器装这里，缺了会"装完验证失败"死循环
    ];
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

// 中文 Windows 的 cmd/PowerShell 输出是 GBK，npm 等跨平台工具输出 UTF-8：
// 先按 UTF-8 严格解码，失败回退 GBK。不处理这个，中文报错全是乱码，错误翻译永远失效。
function decodeBuf(buf) {
  if (!buf || !buf.length) return '';
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { try { return new TextDecoder('gbk').decode(buf); } catch { return buf.toString('utf8'); } }
}

// cmd /s /c 模式下手工拼串：含空格或 cmd 特殊字符（>|&^()%!）的参数一律加引号，
// 否则 cmd 会把 setTimeout(()=>{}) 里的 > 解析成重定向
function quoteJoin(command, args) {
  const q = (s) => (/[\s<>&|"^()%!]/.test(s) ? `"${s}"` : s);
  return [command, ...args].map(q).join(' ');
}

// 超时/终止时必须杀掉整棵进程树：cmd 包装下只 kill cmd.exe，
// npm/msiexec 会变孤儿继续写全局目录，用户重试就会出现双 npm 并发写坏安装
function killTree(child, platform = process.platform) {
  if (platform === 'win32') {
    if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); }
    catch { try { child.kill('SIGKILL'); } catch { /* 已经死了就算成功 */ } }
  }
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
      // posix 下 detached 才能用负 pid 杀整组进程
      detached: platform !== 'win32',
    });
    const outChunks = [], errChunks = [];
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { killTree(child, platform); finish({ code: null, stdout: decodeBuf(Buffer.concat(outChunks)), stderr: decodeBuf(Buffer.concat(errChunks)), timedOut: true }); }, timeoutMs);
    child.stdout.on('data', (d) => { outChunks.push(d); if (onOutput) onOutput('out', decodeBuf(d)); });
    child.stderr.on('data', (d) => { errChunks.push(d); if (onOutput) onOutput('err', decodeBuf(d)); });
    child.on('error', (err) => finish({ code: null, stdout: decodeBuf(Buffer.concat(outChunks)), stderr: decodeBuf(Buffer.concat(errChunks)) + err.message, timedOut: false, spawnError: err.code }));
    child.on('close', (code) => finish({ code, stdout: decodeBuf(Buffer.concat(outChunks)), stderr: decodeBuf(Buffer.concat(errChunks)), timedOut: false }));
  });
}

module.exports = { runCommand, buildEnv, knownDirs, quoteJoin, decodeBuf, killTree };
