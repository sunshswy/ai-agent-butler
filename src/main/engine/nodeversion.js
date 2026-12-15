// Node 版本规则（纯函数，不碰系统，方便单测）。
// 背景：各家智能体对 Node 的要求差异很大且经常变，例如 OpenClaw 要求
// ">=24.16.0 <25 || >=26.1.0"——只比较大版本号会误判，所以配方用 min + excludeMajors 精确表达。

function parseVersion(text) {
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || ''));
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], raw: m[0] } : null;
}

function cmp(a, b) {
  return (a.major - b.major) || (a.minor - b.minor) || (a.patch - b.patch);
}

// dep 三种写法：
//   { type:'node', minVersion: 22 }                                  只卡大版本
//   { type:'node', min:'24.16.0', maxMajor: 24, excludeMajors:[25] }  精确到小版本，限定大版本范围
//   { type:'node', anyOf:[ {min:'24.16.0', maxMajor:24}, {min:'26.1.0'} ] }  "或"关系，满足任意一个即可
function nodeSatisfied(version, dep) {
  if (!version) return false;
  if (Array.isArray(dep.anyOf)) return dep.anyOf.some((d) => nodeSatisfied(version, d));
  if (Array.isArray(dep.excludeMajors) && dep.excludeMajors.includes(version.major)) return false;
  if (dep.maxMajor !== undefined && version.major > dep.maxMajor) return false;
  if (dep.min) {
    const min = parseVersion(dep.min);
    return !!min && cmp(version, min) >= 0;
  }
  return version.major >= (dep.minVersion || 18);
}

// nodejs.org/dist/index.json 按新到旧排列，lts 为非空字符串的才是 LTS。
// 取第一条 LTS = 最新 LTS 线的最新版；预发布版（v27.0.0-alpha.0）lts 为 false，自然被跳过。
function pickLts(list) {
  if (!Array.isArray(list)) return null;
  const hit = list.find((v) => v && v.lts && /^v\d+\.\d+\.\d+$/.test(v.version));
  return hit ? hit.version : null;
}

// npm 11.16 起支持 --allow-scripts=<包名>；npm 12 起默认拦截安装脚本，不带这个参数会装出残缺的包
function npmSupportsAllowScripts(version) {
  const v = parseVersion(version);
  if (!v) return false;
  return v.major > 11 || (v.major === 11 && v.minor >= 16);
}

// 已装版本是否比最新版旧（两边都能解析出 大.小.补丁 才比较，否则不算"有更新"，宁可不提示）
function isNewer(installedText, latestText) {
  const a = parseVersion(installedText);
  const b = parseVersion(latestText);
  return !!(a && b && cmp(b, a) > 0);
}

module.exports = { parseVersion, cmp, isNewer, nodeSatisfied, pickLts, npmSupportsAllowScripts };
