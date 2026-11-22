// 环境与智能体检测。
// 检测 = 跑 verify 命令看退出码；版本号从输出里正则提取。
const { runCommand } = require('./runner');

function parseVersion(text) {
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(text || '');
  return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null;
}

// "gemini --version" → { command: 'gemini', args: ['--version'] }
function splitCommand(cmd) {
  const parts = String(cmd).trim().split(/\s+/);
  return { command: parts[0], args: parts.slice(1) };
}

async function detectNode({ run = runCommand, platform = process.platform } = {}) {
  const r = await run('node', ['-v'], { platform, timeoutMs: 30000 });
  const v = parseVersion(r.stdout);
  return v ? { found: true, version: r.stdout.trim(), major: v.major } : { found: false };
}

async function depSatisfied(dep, ctx = {}) {
  if (dep.type !== 'node') return { ok: true, note: `未知依赖 ${dep.type}，按已满足处理` };
  const n = await detectNode(ctx);
  const min = dep.minVersion || 18;
  return { ok: n.found && n.major >= min, node: n, need: min };
}

async function detectAgent(recipe, { run = runCommand, platform = process.platform } = {}) {
  const { command, args } = splitCommand(recipe.verify.command);
  const r = await run(command, args, { platform, timeoutMs: 30000 });
  const version = (r.stdout || '').trim().split('\n')[0] || null;
  return { installed: r.code === (recipe.verify.expectExit ?? 0), version };
}

module.exports = { parseVersion, splitCommand, detectNode, depSatisfied, detectAgent };
