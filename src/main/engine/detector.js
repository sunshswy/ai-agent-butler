// 环境与智能体检测。
// 检测 = 跑 verify 命令看退出码；版本号从输出里正则提取。
// 登录检测 = 跑配方的 loginCheck 命令（如 codex login status），退出码 0 视为已登录。
const { runCommand } = require('./runner');
const { parseVersion, nodeSatisfied } = require('./nodeversion');

// "gemini --version" → { command: 'gemini', args: ['--version'] }
function splitCommand(cmd) {
  const parts = String(cmd).trim().split(/\s+/);
  return { command: parts[0], args: parts.slice(1) };
}

async function detectNode({ run = runCommand, platform = process.platform, extraDirs = [] } = {}) {
  const r = await run('node', ['-v'], { platform, timeoutMs: 30000, extraDirs });
  const parsed = parseVersion(r.stdout);
  return parsed ? { found: true, version: r.stdout.trim(), parsed } : { found: false, version: null, parsed: null };
}

async function depSatisfied(dep, ctx = {}) {
  if (dep.type !== 'node') return { ok: true, note: `未知依赖 ${dep.type}，按已满足处理` };
  const n = await detectNode(ctx);
  return { ok: nodeSatisfied(n.parsed, dep), node: n, need: dep };
}

async function detectAgent(recipe, { run = runCommand, platform = process.platform, extraDirs = [] } = {}) {
  const { command, args } = splitCommand(recipe.verify.command);
  const r = await run(command, args, { platform, timeoutMs: 30000, extraDirs });
  const version = (r.stdout || '').trim().split('\n')[0] || (r.stderr || '').trim().split('\n')[0] || null;
  // 判断规则和安装后的验证保持一致：退出码符合，或输出里有版本号（有的工具 --version 退出码不是 0，如 iFlow）。
  // 两边不一致的话，装完显示成功、重启又变回"未安装"。
  const outputOk = !!(recipe.verify.outputPattern && new RegExp(recipe.verify.outputPattern).test(`${r.stdout}\n${r.stderr}`));
  return { installed: r.code === (recipe.verify.expectExit ?? 0) || outputOk, version };
}

// 返回 'yes' | 'no' | 'unknown'（配方没配 loginCheck 就是 unknown）
async function checkLogin(recipe, { run = runCommand, platform = process.platform, extraDirs = [] } = {}) {
  if (!(recipe.loginCheck && recipe.loginCheck.command)) return 'unknown';
  const { command, args } = splitCommand(recipe.loginCheck.command);
  const r = await run(command, args, { platform, timeoutMs: 30000, extraDirs });
  return r.code === (recipe.loginCheck.expectExit ?? 0) ? 'yes' : 'no';
}

module.exports = { parseVersion, splitCommand, detectNode, depSatisfied, detectAgent, checkLogin };
