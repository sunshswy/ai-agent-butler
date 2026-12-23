// 配方加载与白名单校验。
// 安全是硬约束：配方只能使用白名单步骤类型，URL 必须 https，
// npm 包名必须合法（防注入，因为 Windows 上要拼成 cmd 字符串执行）。
// 给小白看的字段（account/region/usage）必填：每张卡片都要回答"要什么账号、国内能不能用、装完怎么用"。
// 卸载也走白名单步骤（npm-uninstall / remove-dir / script-run / command），不允许配方删主目录以外的路径。
const fs = require('fs');
const path = require('path');

const STEP_KINDS = ['npm-global', 'download-install', 'script-run', 'command', 'require', 'npm-uninstall', 'remove-dir'];
const DIFFICULTIES = ['入门', '进阶'];
const REGIONS = ['cn', 'global', 'any'];
const NPM_NAME_RE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const isHttps = (u) => typeof u === 'string' && u.startsWith('https://');
const isCmd = (c) => typeof c === 'string' && c.trim().length > 0 && !/[\r\n]/.test(c);

// 只允许删主目录里面的子目录（配方写 ~/xxx）：绝对路径、"~/" 本身、带 .. 的路径一律拒绝
function safeHomePath(p) {
  if (typeof p !== 'string' || !/^~[\\/]/.test(p)) return false;
  const rest = p.slice(2);
  if (!rest) return false;
  return !rest.split(/[\\/]/).some((seg) => !seg || seg === '.' || seg === '..');
}

function validateSteps(steps, at, errs) {
  steps.forEach((s, i) => {
    const where = `${at}[${i}]`;
    if (!STEP_KINDS.includes(s.kind)) errs.push(`${where}.kind 不合法: ${s.kind}`);
    if ((s.kind === 'script-run' || s.kind === 'command') && !isCmd(s.command)) errs.push(`${where} 缺 command（单行命令）`);
    if (s.kind === 'require') {
      if (!isCmd(s.command)) errs.push(`${where} 缺 command（单行命令）`);
      // 缺了必须告诉用户"缺什么、去哪装"，否则不如不做检查
      if (!s.failTitle || !s.failDetail) errs.push(`${where} 的 require 步骤需要 failTitle 和 failDetail（告诉用户缺什么、怎么补）`);
    }
    if (s.kind === 'script-run') {
      if (s.preflightUrl && !isHttps(s.preflightUrl)) errs.push(`${where}.preflightUrl 必须 https`);
      if (s.elevate !== undefined && typeof s.elevate !== 'boolean') errs.push(`${where}.elevate 必须是布尔值`);
    }
    if (s.kind === 'npm-global' || s.kind === 'npm-uninstall') {
      if (!s.package) errs.push(`${where} 缺 package`);
      else if (!NPM_NAME_RE.test(s.package)) errs.push(`${where}.package 不是合法 npm 包名`);
    }
    if (s.kind === 'download-install') {
      if (!(s.url && s.fileName)) errs.push(`${where} 缺 url/fileName`);
      else if (!/^[A-Za-z0-9._-]+$/.test(s.fileName)) errs.push(`${where}.fileName 只能是纯文件名（防路径遍历）`);
    }
    if (s.kind === 'remove-dir') {
      if (!(Array.isArray(s.paths) && s.paths.length)) errs.push(`${where} 缺 paths（要删的目录列表）`);
      else if (!s.paths.every(safeHomePath)) errs.push(`${where}.paths 只允许写主目录下的子目录，如 ~/.kimi-code`);
    }
    for (const u of [s.url, s.checksumUrl]) if (u && !isHttps(u)) errs.push(`${where} 的 URL 必须 https`);
  });
}

function validateRecipe(r) {
  const errs = [];
  const need = (v, name) => { if (!v) errs.push(`缺少 ${name}`); };
  const type = r.type === undefined ? 'cli' : r.type;
  if (!r.id || !/^[a-z0-9-]+$/.test(r.id)) errs.push('缺少合法的 id（小写字母数字连字符）');
  if (type !== 'cli' && type !== 'app') { errs.push('type 必须是 cli（命令行智能体）或 app（桌面软件导航卡）'); return errs; }
  need(r.name, 'name');
  need(r.tagline, 'tagline');
  if (!REGIONS.includes(r.region)) errs.push('region 必须是 cn（国内直连）/ global（需要国际网络）/ any（取决于接的模型）');
  need(r.account, 'account（需要什么账号，给小白看的一句人话）');
  if (type === 'app') {
    // 桌面软件导航卡：管家只负责"导到官网"，不负责安装，所以不需要 deps/install/verify
    need(r.vendor, 'vendor（厂商名）');
    need(r.homepage, 'homepage（官方下载页，必须是 https）');
    if (r.homepage && !isHttps(r.homepage)) errs.push('homepage 必须 https');
    if (r.free !== undefined && ![true, false, 'limited'].includes(r.free)) errs.push('free 必须是 true / limited / false');
    if (r.notice !== undefined && typeof r.notice !== 'string') errs.push('notice 必须是字符串');
    if (r.order !== undefined && !Number.isInteger(r.order)) errs.push('order 必须是整数');
    if (r.featured !== undefined && typeof r.featured !== 'boolean') errs.push('featured 必须是布尔值');
    return errs;
  }
  if (!DIFFICULTIES.includes(r.difficulty)) errs.push('difficulty 必须是 入门 或 进阶');
  // 注意 steps 必须非空：空数组的 every() 恒为 true，会漏掉"装完怎么用"一条都没写的情况
  if (!(r.usage && Array.isArray(r.usage.steps) && r.usage.steps.length && r.usage.steps.every((s) => typeof s === 'string' && s.trim()))) errs.push('usage.steps 至少要有一条装完怎么用的说明');
  if (!Array.isArray(r.deps)) errs.push('deps 必须是数组');
  const depErrs = (d, at) => {
    if (!d || d.type !== 'node') return [`${at} 只支持 node`];
    const es = [];
    if (d.min !== undefined && !VERSION_RE.test(d.min)) es.push(`${at}.min 必须是完整版本号，如 24.16.0`);
    if (d.excludeMajors !== undefined && !(Array.isArray(d.excludeMajors) && d.excludeMajors.every((n) => Number.isInteger(n)))) es.push(`${at}.excludeMajors 必须是整数数组`);
    if (d.maxMajor !== undefined && !Number.isInteger(d.maxMajor)) es.push(`${at}.maxMajor 必须是整数`);
    if (d.minVersion !== undefined && !Number.isInteger(d.minVersion)) es.push(`${at}.minVersion 必须是整数`);
    if (d.anyOf !== undefined) {
      if (!(Array.isArray(d.anyOf) && d.anyOf.length)) es.push(`${at}.anyOf 必须是非空数组`);
      else d.anyOf.forEach((sub, j) => es.push(...depErrs({ type: 'node', ...sub }, `${at}.anyOf[${j}]`)));
    }
    return es;
  };
  (Array.isArray(r.deps) ? r.deps : []).forEach((d, i) => errs.push(...depErrs(d, `deps[${i}]`)));
  for (const plat of ['win', 'mac']) {
    const steps = r.install && r.install[plat];
    if (!Array.isArray(steps) || !steps.length) { errs.push(`install.${plat} 缺步骤`); continue; }
    validateSteps(steps, `install.${plat}`, errs);
    // uninstall 可选：没写就默认对每个 npm-global 步骤做 npm uninstall -g
    const un = r.uninstall && r.uninstall[plat];
    if (r.uninstall !== undefined) {
      if (!Array.isArray(un) || !un.length) errs.push(`uninstall.${plat} 缺步骤`);
      else validateSteps(un, `uninstall.${plat}`, errs);
    }
  }
  if (!(r.verify && isCmd(r.verify.command))) errs.push('缺少 verify.command');
  else if (r.verify.outputPattern) { try { new RegExp(r.verify.outputPattern); } catch { errs.push('verify.outputPattern 不是合法正则'); } }
  if (r.launch !== undefined && !isCmd(r.launch)) errs.push('launch 必须是单行命令');
  if (r.notice !== undefined && typeof r.notice !== 'string') errs.push('notice 必须是字符串（卡片上的一句话提醒）');
  if (r.loginCheck && !isCmd(r.loginCheck.command)) errs.push('loginCheck 缺 command');
  if (r.postInstall && !(isCmd(r.postInstall.command) && r.postInstall.guide)) errs.push('postInstall 需要 command 和 guide');
  if (r.latestUrl !== undefined && !isHttps(r.latestUrl)) errs.push('latestUrl 必须 https');
  if (r.extraPath) {
    for (const plat of ['win', 'mac']) {
      const list = r.extraPath[plat];
      if (list !== undefined && !(Array.isArray(list) && list.every((d) => typeof d === 'string' && d.trim()))) errs.push(`extraPath.${plat} 必须是字符串数组`);
    }
  }
  return errs;
}

function loadRecipes(dir) {
  const out = [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const seen = new Set();
  for (const f of files) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { throw new Error(`配方 ${f} JSON 解析失败：${e.message}`); }
    const errs = validateRecipe(r);
    if (errs.length) throw new Error(`配方 ${f} 不合法：${errs.join('；')}`);
    if (seen.has(r.id)) throw new Error(`配方 id 重复：${r.id}`);
    seen.add(r.id);
    out.push(r);
  }
  if (!out.length) throw new Error(`目录 ${dir} 里没有任何配方`);
  return out;
}

// 当前平台上所有配方的额外 PATH 目录（官方脚本自带的安装目录）
function extraDirsFor(recipe, platform) {
  const key = platform === 'darwin' ? 'mac' : 'win';
  return (recipe && recipe.extraPath && Array.isArray(recipe.extraPath[key])) ? recipe.extraPath[key] : [];
}

// "打开使用"的命令：配方指定 launch，否则取 verify 命令的第一个词（如 gemini --version → gemini）
function launchCommand(recipe) {
  return recipe.launch || String(recipe.verify.command).trim().split(/\s+/)[0];
}

// 卸载步骤：配方显式写了就用它；否则对每个 npm-global 步骤自动做 npm uninstall -g
function uninstallStepsFor(recipe, platform) {
  const key = platform === 'darwin' ? 'mac' : 'win';
  if (!recipe || recipe.type === 'app') return null; // 桌面软件导航卡没有安装步骤，也就无从卸载
  if (recipe.uninstall) return Array.isArray(recipe.uninstall[key]) ? recipe.uninstall[key] : null;
  const steps = [];
  for (const s of (recipe.install && recipe.install[key]) || []) {
    if (s.kind === 'npm-global' && s.package) steps.push({ kind: 'npm-uninstall', package: s.package, label: `卸载 ${recipe.name}` });
  }
  return steps.length ? steps : null;
}

// 查最新版从哪来：配方写了 latestUrl 就取那个地址的纯文本版本号；否则用 npm-global 的包名查 npm 注册表。
// 桌面软件导航卡没有安装步骤，也就没有版本可查
function latestSourceFor(recipe, platform) {
  if (!recipe || recipe.type === 'app') return null;
  if (recipe.latestUrl) return { type: 'text', url: recipe.latestUrl };
  const key = platform === 'darwin' ? 'mac' : 'win';
  const step = ((recipe.install && recipe.install[key]) || []).find((s) => s.kind === 'npm-global' && s.package);
  return step ? { type: 'npm', package: step.package } : null;
}

module.exports = {
  validateRecipe, loadRecipes, extraDirsFor, launchCommand, uninstallStepsFor, latestSourceFor,
  STEP_KINDS, NPM_NAME_RE, REGIONS,
};
