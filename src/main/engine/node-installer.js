// Node.js 自动安装。
// 不硬编码版本号：运行时从 nodejs.org 官方 dist index 选最新 LTS 线，
// 下载时用官方 SHASUMS256.txt 校验，防止下载损坏或被篡改。
const LATEST_LINE = 24;   // 2026-10 起的 LTS 大版本线
const FALLBACK_LINE = 22; // 24 线拿不到时回退

async function pickNodeVersion({ fetchJson, line = LATEST_LINE } = {}) {
  // 15 秒超时：nodejs.org 连不上就早点失败回退 22 线/报错，不能把全局安装锁占死几分钟
  const getJson = fetchJson || ((u) => fetch(u, { signal: AbortSignal.timeout(15000) }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }));
  const list = await getJson('https://nodejs.org/dist/index.json');
  if (!Array.isArray(list) || !list.length) throw new Error('nodejs.org 返回了空版本列表');
  let pick = list.find((v) => v.lts && v.version.startsWith(`v${line}.`));
  if (!pick) pick = list.find((v) => v.lts && v.version.startsWith(`v${FALLBACK_LINE}.`));
  if (!pick) throw new Error('nodejs.org 上没找到可用的 LTS 版本');
  return pick.version; // 形如 v24.x.y
}

async function buildNodeSteps(platform, ctx = {}) {
  const ver = await pickNodeVersion(ctx);
  const base = `https://nodejs.org/dist/${ver}`;
  const fileName = platform === 'win32' ? `node-${ver}-x64.msi` : `node-${ver}.pkg`;
  return [{
    kind: 'download-install',
    label: `下载并安装 Node.js ${ver.replace('v', '')}` + (platform === 'win32' ? '（会弹一次授权窗口，请点"是"）' : ''),
    url: `${base}/${fileName}`,
    fileName,
    checksumUrl: `${base}/SHASUMS256.txt`,
    installer: platform === 'win32' ? 'msi' : 'pkg',
    postHint: platform === 'win32' ? null : '请在弹出的安装窗口里点 继续 → 安装 → 输入开机密码 → 完成',
    waitCheck: platform === 'win32' ? undefined : 'node -v', // pkg 图形安装是异步的，轮询等用户点完
  }];
}

module.exports = { pickNodeVersion, buildNodeSteps, LATEST_LINE, FALLBACK_LINE };
