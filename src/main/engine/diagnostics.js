// "电脑体检"：全是只读检查。给"装不上"的小白一份看得懂、能一键复制发给帮忙的人的结果。
// 检查项：Node、npm 与软件源、磁盘剩余空间、代理设置、几个关键网站能不能连上。
const fs = require('fs');
const os = require('os');
const { runCommand } = require('./runner');
const net = require('./net');
const { parseVersion } = require('./nodeversion');

// [id, 标题, 地址, 连不上时的说明]
const SITES = [
  ['mirror', '国内软件源（下载安装包用）', 'https://registry.npmmirror.com/', '装智能体的安装包从这里下载，连不上就装不了。'],
  ['npmjs', '官方软件源（备用）', 'https://registry.npmjs.org/', '国内软件源出问题时会用它，连不上不影响大多数安装。'],
  ['node', 'Node.js 官网', 'https://nodejs.org/dist/index.json', '电脑上没有 Node.js 时要从这里下载安装。'],
  ['github', 'GitHub', 'https://github.com/', '很多智能体要用 GitHub 账号登录。'],
  ['global', '国际网络', 'https://www.google.com/generate_204', 'Gemini、Codex、Claude 等需要国际网络才能登录和使用。连不上说明你还没开国际网络。'],
];

function diskFreeBytes(dir) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return null; }
}
const gb = (n) => (n / 2 ** 30).toFixed(1);

function proxyInfo(env = process.env) {
  const pick = (env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy || '');
  return typeof pick === 'string' ? pick.trim() : '';
}

async function runDiagnostics({ run = runCommand, probe = net.probeUrl, platform = process.platform, extraDirs = [], env = process.env, home = os.homedir, freeBytes } = {}) {
  const checks = [];
  const opt = { platform, timeoutMs: 20000, extraDirs };

  // 1. Node.js
  const n = await run('node', ['-v'], opt);
  const parsed = parseVersion(n.stdout);
  checks.push(parsed
    ? { id: 'node', level: 'ok', summary: `Node.js ${n.stdout.trim()}`, detail: '' }
    : { id: 'node', level: 'warn', summary: '电脑上没有 Node.js（或版本太旧）', detail: '不用自己装：安装智能体时我会自动帮你装。' });

  // 2. npm 与软件源
  const nv = await run('npm', ['-v'], opt);
  const reg = await run('npm', ['config', 'get', 'registry'], opt);
  const registry = (reg.stdout || '').trim();
  const npmOk = nv.code === 0;
  checks.push({
    id: 'npm', level: npmOk ? 'ok' : 'warn',
    summary: npmOk ? `npm ${nv.stdout.trim()}，软件源 ${registry}` : '没有找到 npm',
    detail: npmOk ? '' : 'npm 是随 Node.js 一起装的，装好 Node.js 就有了。',
  });

  // 3. 磁盘（Node.js 和智能体默认都装在系统盘）
  const free = freeBytes === undefined ? diskFreeBytes(home()) : freeBytes;
  if (free !== null) {
    checks.push({
      id: 'disk', level: free < 2 * 2 ** 30 ? 'fail' : free < 8 * 2 ** 30 ? 'warn' : 'ok',
      summary: `系统盘剩余 ${gb(free)} GB`,
      detail: free < 2 * 2 ** 30 ? '空间太少了，安装大概率会失败。先清理出至少 5 GB 再装。' : free < 8 * 2 ** 30 ? '空间偏少，装大一点的智能体（如 OpenClaw）可能不够。' : '',
    });
  }

  // 4. 代理
  const px = proxyInfo(env);
  const npmProxy = await run('npm', ['config', 'get', 'proxy'], opt);
  const npmProxyVal = ((npmProxy.stdout || '').trim() || '').replace(/^null$/i, '');
  const proxyText = px || npmProxyVal;
  checks.push({
    id: 'proxy', level: proxyText ? 'info' : 'ok',
    summary: proxyText ? `设置了代理：${proxyText}` : '没有设置代理（家庭宽带一般是正常的）',
    detail: proxyText ? '如果你不知道这是什么，可能装不上和它有关。可以让帮你的人看看这项。' : '',
  });

  // 5. 网络（并发探测，互不拖累）
  const probes = await Promise.all(SITES.map(async ([id, title, url, why]) => {
    const p = await probe(url, 6000);
    return { id, title, url, why, ...p };
  }));
  for (const p of probes) {
    const why = p.ok ? '' : (p.error === 'TIMEOUT' || p.ms >= 5900 ? '超时' : String(p.error));
    checks.push({
      id: `net-${p.id}`, level: p.ok ? 'ok' : (p.id === 'mirror' || p.id === 'node' ? 'fail' : 'warn'),
      summary: `${p.title}：${p.ok ? `能连上（${p.ms} 毫秒）` : `连不上（${why}）`}`,
      detail: p.ok ? '' : p.why,
    });
  }
  return checks;
}

function formatDiagnostics(checks, meta = {}) {
  const mark = { ok: '✅', warn: '⚠️', fail: '❌', info: 'ℹ️' };
  const lines = [
    `AI智能体管家 电脑体检 ${meta.time || ''}`,
    `系统：${meta.platform || ''}　工具版本：${meta.appVersion || ''}`,
    ...checks.map((c) => `${mark[c.level] || '•'} ${c.summary}${c.detail ? `\n     ${c.detail}` : ''}`),
  ];
  return lines.join('\n');
}

module.exports = { runDiagnostics, formatDiagnostics, proxyInfo, diskFreeBytes, SITES };
