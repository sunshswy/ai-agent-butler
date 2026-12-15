// 配方加载与白名单校验。
// 安全是硬约束：配方只能使用 4 种白名单步骤类型，URL 必须 https，
// npm 包名必须合法（防注入，因为 Windows 上要拼成 cmd 字符串执行）。
// 给小白看的字段（account/region/usage）必填：每张卡片都要回答"要什么账号、国内能不能用、装完怎么用"。
const fs = require('fs');
const path = require('path');

const STEP_KINDS = ['npm-global', 'download-install', 'script-run', 'command', 'require'];
const DIFFICULTIES = ['入门', '进阶'];
const REGIONS = ['cn', 'global', 'any'];
const NPM_NAME_RE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const isHttps = (u) => typeof u === 'string' && u.startsWith('https://');
const isCmd = (c) => typeof c === 'string' && c.trim().length > 0 && !/[\r\n]/.test(c);

function validateRecipe(r) {
  const errs = [];
  const need = (v, name) => { if (!v) errs.push(`缺少 ${name}`); };
  if (!r.id || !/^[a-z0-9-]+$/.test(r.id)) errs.push('缺少合法的 id（小写字母数字连字符）');
  need(r.name, 'name');
  need(r.tagline, 'tagline');
  if (!DIFFICULTIES.includes(r.difficulty)) errs.push('difficulty 必须是 入门 或 进阶');
  if (!REGIONS.includes(r.region)) errs.push('region 必须是 cn（国内直连）/ global（需要国际网络）/ any（取决于接的模型）');
  need(r.account, 'account（需要什么账号，给小白看的一句人话）');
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
    steps.forEach((s, i) => {
      const at = `install.${plat}[${i}]`;
      if (!STEP_KINDS.includes(s.kind)) errs.push(`${at}.kind 不合法: ${s.kind}`);
      if ((s.kind === 'script-run' || s.kind === 'command') && !isCmd(s.command)) errs.push(`${at} 缺 command（单行命令）`);
      if (s.kind === 'require') {
        if (!isCmd(s.command)) errs.push(`${at} 缺 command（单行命令）`);
        // 缺了必须告诉用户"缺什么、去哪装"，否则不如不做检查
        if (!s.failTitle || !s.failDetail) errs.push(`${at} 的 require 步骤需要 failTitle 和 failDetail（告诉用户缺什么、怎么补）`);
      }
      if (s.kind === 'script-run') {
        if (s.preflightUrl && !isHttps(s.preflightUrl)) errs.push(`${at}.preflightUrl 必须 https`);
        if (s.elevate !== undefined && typeof s.elevate !== 'boolean') errs.push(`${at}.elevate 必须是布尔值`);
      }
      if (s.kind === 'npm-global') {
        if (!s.package) errs.push(`${at} 缺 package`);
        else if (!NPM_NAME_RE.test(s.package)) errs.push(`${at}.package 不是合法 npm 包名`);
      }
      if (s.kind === 'download-install') {
        if (!(s.url && s.fileName)) errs.push(`${at} 缺 url/fileName`);
        else if (!/^[A-Za-z0-9._-]+$/.test(s.fileName)) errs.push(`${at}.fileName 只能是纯文件名（防路径遍历）`);
      }
      for (const u of [s.url, s.checksumUrl]) if (u && !isHttps(u)) errs.push(`${at} 的 URL 必须 https`);
    });
  }
  if (!(r.verify && isCmd(r.verify.command))) errs.push('缺少 verify.command');
  else if (r.verify.outputPattern) { try { new RegExp(r.verify.outputPattern); } catch { errs.push('verify.outputPattern 不是合法正则'); } }
  if (r.launch !== undefined && !isCmd(r.launch)) errs.push('launch 必须是单行命令');
  if (r.notice !== undefined && typeof r.notice !== 'string') errs.push('notice 必须是字符串（卡片上的一句话提醒）');
  if (r.loginCheck && !isCmd(r.loginCheck.command)) errs.push('loginCheck 缺 command');
  if (r.postInstall && !(isCmd(r.postInstall.command) && r.postInstall.guide)) errs.push('postInstall 需要 command 和 guide');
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

module.exports = { validateRecipe, loadRecipes, extraDirsFor, launchCommand, STEP_KINDS, NPM_NAME_RE, REGIONS };
