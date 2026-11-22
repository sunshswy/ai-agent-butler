// 配方加载与白名单校验。
// 安全是硬约束：配方只能使用 4 种白名单步骤类型，URL 必须 https，
// npm 包名必须合法（防注入，因为 Windows 上要拼成 cmd 字符串执行）。
const fs = require('fs');
const path = require('path');

const STEP_KINDS = ['npm-global', 'download-install', 'script-run', 'command'];
const DIFFICULTIES = ['入门', '进阶'];
const NPM_NAME_RE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;

function validateRecipe(r) {
  const errs = [];
  const need = (v, name) => { if (!v) errs.push(`缺少 ${name}`); };
  if (!r.id || !/^[a-z0-9-]+$/.test(r.id)) errs.push('缺少合法的 id（小写字母数字连字符）');
  need(r.name, 'name');
  need(r.tagline, 'tagline');
  if (!DIFFICULTIES.includes(r.difficulty)) errs.push('difficulty 必须是 入门 或 进阶');
  if (!Array.isArray(r.deps)) errs.push('deps 必须是数组');
  for (const plat of ['win', 'mac']) {
    const steps = r.install && r.install[plat];
    if (!Array.isArray(steps) || !steps.length) { errs.push(`install.${plat} 缺步骤`); continue; }
    steps.forEach((s, i) => {
      const at = `install.${plat}[${i}]`;
      if (!STEP_KINDS.includes(s.kind)) errs.push(`${at}.kind 不合法: ${s.kind}`);
      if ((s.kind === 'script-run' || s.kind === 'command') && !s.command) errs.push(`${at} 缺 command`);
      if (s.kind === 'npm-global') {
        if (!s.package) errs.push(`${at} 缺 package`);
        else if (!NPM_NAME_RE.test(s.package)) errs.push(`${at}.package 不是合法 npm 包名`);
      }
      if (s.kind === 'download-install') {
        if (!(s.url && s.fileName)) errs.push(`${at} 缺 url/fileName`);
        else if (!/^[A-Za-z0-9._-]+$/.test(s.fileName)) errs.push(`${at}.fileName 只能是纯文件名（防路径遍历）`);
      }
      for (const u of [s.url, s.checksumUrl]) if (u && !u.startsWith('https://')) errs.push(`${at} 的 URL 必须 https`);
    });
  }
  if (!(r.verify && r.verify.command)) errs.push('缺少 verify.command');
  if (r.postInstall && !(r.postInstall.command && r.postInstall.guide)) errs.push('postInstall 需要 command 和 guide');
  return errs;
}

function loadRecipes(dir) {
  const out = [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { throw new Error(`配方 ${f} JSON 解析失败：${e.message}`); }
    const errs = validateRecipe(r);
    if (errs.length) throw new Error(`配方 ${f} 不合法：${errs.join('；')}`);
    out.push(r);
  }
  if (!out.length) throw new Error(`目录 ${dir} 里没有任何配方`);
  return out;
}

module.exports = { validateRecipe, loadRecipes, STEP_KINDS, NPM_NAME_RE };
