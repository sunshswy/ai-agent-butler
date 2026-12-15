// Node.js 自动安装。
// 不硬编码版本线：运行时从 nodejs.org 官方 dist index 取"最新 LTS"（见 nodeversion.pickLts），
// 下载时用官方 SHASUMS256.txt 校验，防止下载损坏或被篡改。
// 教训：曾经写死"24 线"，半年后最新 LTS 已经是 26，写死的版本线一定会过时。
const { pickLts } = require('./nodeversion');
const net = require('./net');

const INDEX_URL = 'https://nodejs.org/dist/index.json';

async function pickNodeVersion({ fetchJson, fetchText, index } = {}) {
  let list = index;
  if (!Array.isArray(list)) {
    if (fetchJson) {
      list = await fetchJson(INDEX_URL);
    } else {
      // 20 秒超时：nodejs.org 连不上就早点失败，不能把全局安装锁占死几分钟
      const text = await (fetchText || net.fetchText)(INDEX_URL, { timeoutMs: 20000 });
      list = JSON.parse(text);
    }
  }
  const version = pickLts(list);
  if (!version) throw new Error('nodejs.org 上没找到可用的 LTS 版本');
  return version; // 形如 v26.15.0
}

// current：电脑上现有的 Node（可能没有，也可能版本不满足要求），用来把步骤说明写成人话
async function buildNodeSteps(platform, ctx = {}, { current } = {}) {
  const ver = await pickNodeVersion(ctx);
  const base = `https://nodejs.org/dist/${ver}`;
  const fileName = platform === 'win32' ? `node-${ver}-x64.msi` : `node-${ver}.pkg`;
  const upgrading = !!(current && current.found);
  const verb = upgrading ? '升级' : '安装';
  return [{
    kind: 'download-install',
    label: `${verb} Node.js ${ver.replace('v', '')}` + (platform === 'win32' ? '（会弹一次授权窗口，请点"是"）' : ''),
    detail: upgrading ? `你电脑上的 Node.js ${current.version} 版本不满足要求，需要换成 ${ver.replace('v', '')}` : '这些智能体需要 Node.js 才能运行',
    url: `${base}/${fileName}`,
    fileName,
    checksumUrl: `${base}/SHASUMS256.txt`,
    installer: platform === 'win32' ? 'msi' : 'pkg',
    postHint: platform === 'win32' ? null : '请在弹出的安装窗口里点 继续 → 安装 → 输入开机密码 → 完成',
    waitCheck: platform === 'win32' ? undefined : 'node -v', // pkg 图形安装是异步的，轮询等用户点完
  }];
}

module.exports = { pickNodeVersion, buildNodeSteps, INDEX_URL };
