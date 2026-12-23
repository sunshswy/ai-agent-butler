// 渲染进程：纯展示 + 发指令，没有业务逻辑（业务全在主进程引擎里）。
const $ = (s) => document.querySelector(s);
const C = window.ButlerCatalog;
const esc = C.escapeHTML;

let agents = [];
let view = { q: '', chip: 'all' };
let panelId = null;          // 安装/卸载面板当前展示的智能体
let usageId = null;          // "怎么用"弹窗当前展示的智能体
let confirmId = null;        // 卸载确认弹窗当前针对的智能体
let diagText = '';
const live = {};             // id -> 安装/卸载过程的界面状态（步骤/阶段/用时），面板可以随时切回来看进度
let elapsedTimer = null;

const newLive = (mode = 'install') => ({ mode, steps: [], phase: 'installing', startedAt: Date.now(), activity: '', download: '', notice: '', error: null, version: null, cancelling: false });
const byId = (id) => agents.find((a) => a.id === id);

// ---------- 卡片 ----------
function actionsHTML(a) {
  const id = esc(a.id);
  // 桌面软件导航卡：管家不安装、不卸载，只负责把用户带到官方下载页
  if (a.type === 'app') return `<button class="btn primary big" data-act="home" data-id="${id}">⬇️ 打开官方下载页</button>`;
  switch (a.status) {
    case 'not_installed':
      return `<button class="btn primary big" data-act="install" data-id="${id}">立即安装</button>`;
    case 'failed':
      return `<button class="btn primary big" data-act="install" data-id="${id}">重试安装</button>
              <button class="btn big" data-act="diag" data-id="${id}">装不上？体检</button>`;
    case 'installing':
      return `<button class="btn primary big" data-act="progress" data-id="${id}"><span class="spinner"></span> 正在安装 · 点此看进度</button>`;
    case 'uninstalling':
      return `<button class="btn primary big" data-act="progress" data-id="${id}"><span class="spinner"></span> 正在卸载 · 点此看进度</button>`;
    case 'ready': {
      const upd = a.update && a.update.latest
        ? `<button class="btn upgrade big" data-act="upgrade" data-id="${id}">⬆️ 升级到 ${esc(a.update.latest)}</button>` : '';
      return `<button class="btn primary big" data-act="launch" data-id="${id}">▶ 打开使用</button>
              ${a.loginCommand ? `<button class="btn big" data-act="login" data-id="${id}">${a.login === 'no' ? '去登录' : '重新登录'}</button>` : ''}
              ${upd}`;
    }
    default:
      return `<button class="btn big" disabled>检测中…</button>`;
  }
}

function linksHTML(a) {
  if (a.type === 'app') return ''; // 导航卡的按钮就是官网入口，下面不放重复链接
  const id = esc(a.id);
  const links = [`<a href="#" data-act="usage" data-id="${id}">怎么用</a>`];
  if (a.status === 'ready') {
    // 有新版时卡片上已经有"升级到 x.y.z"按钮，这里就不重复放"更新"了
    if (!(a.update && a.update.latest)) links.push(`<a href="#" data-act="reinstall" data-id="${id}" title="重装一遍，顺便更新到最新版">更新 / 重装</a>`);
    if (a.canUninstall) links.push(`<a href="#" data-act="uninstall" data-id="${id}">卸载</a>`);
  }
  if (a.status === 'failed') links.push(`<a href="#" data-act="log" data-id="${id}">查看日志</a>`);
  if (a.homepage) links.push(`<a href="#" data-act="home" data-id="${id}">官网</a>`);
  return links.join('<span class="dot">·</span>');
}

function cardHTML(a) {
  const isApp = a.type === 'app';
  const st = isApp ? { text: '官方下载', cls: 'st-app' } : C.statusLabel(a);
  const region = C.REGION[a.region] || C.REGION.any;
  const free = C.freeLabel(a.free);
  return `
  <div class="card ${a.featured ? 'featured' : ''}" data-card="${esc(a.id)}">
    <div class="card-top">
      <span class="icon">${esc(a.icon)}</span>
      <span class="badge ${st.cls}">${st.text}</span>
    </div>
    <h2>${esc(a.name)}<span class="vendor">${esc(a.vendor)}</span></h2>
    <p class="tagline">${esc(a.tagline)}</p>
    <div class="tags">
      ${isApp ? '' : `<span class="diff ${a.difficulty === '入门' ? 'd-easy' : 'd-hard'}">${esc(a.difficulty)}</span>`}
      <span class="tag ${region.cls}">${region.text}</span>
      ${free ? `<span class="tag ${free.cls}">${free.text}</span>` : ''}
    </div>
    <p class="account">账号：${esc(a.account)}</p>
    ${a.notice ? `<p class="notice-line">⚠️ ${esc(a.notice)}</p>` : ''}
    <div class="actions">${actionsHTML(a)}</div>
    <div class="links">${linksHTML(a)}</div>
  </div>`;
}

function render() {
  const list = C.sortAgents(C.filterAgents(agents, view));
  $('#cards').innerHTML = list.map(cardHTML).join('');
  $('#empty').classList.toggle('hidden', list.length > 0);
  $('#count').textContent = list.length === agents.length ? `共 ${agents.length} 个` : `显示 ${list.length} / ${agents.length} 个`;
}

function renderChips() {
  $('#chips').innerHTML = C.CHIPS.map((c) => `<button class="chip ${view.chip === c.id ? 'on' : ''}" data-chip="${c.id}">${c.text}</button>`).join('');
}

// ---------- 安装面板 ----------
function show(id, on) { $(id).classList.toggle('hidden', !on); }

function openPanel(a, title) {
  panelId = a.id;
  $('#panel-title').textContent = title || `安装 ${a.name}`;
  show('#panel-backdrop', true);
  renderPanel();
}

function closePanel() {
  show('#panel-backdrop', false);
  panelId = null;
  stopElapsed();
}

function startElapsed() {
  stopElapsed();
  elapsedTimer = setInterval(() => {
    const l = live[panelId];
    if (!l || l.phase !== 'installing') return stopElapsed();
    const s = Math.floor((Date.now() - l.startedAt) / 1000);
    $('#panel-elapsed').textContent = `已用 ${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  }, 1000);
}

function stopElapsed() {
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = null;
}

function renderPanel() {
  const a = byId(panelId);
  const l = live[panelId];
  if (!a || !l) return closePanel();
  $('#panel-steps').innerHTML = l.steps.map((s) => {
    const mark = s.state === 'done' ? '✅' : s.state === 'fail' ? '❌' : '<span class="spinner"></span>';
    return `<li class="${s.state}">${mark} ${esc(s.label)}</li>`;
  }).join('');
  const installing = l.phase === 'installing';
  const isUn = l.mode === 'uninstall';
  show('#panel-activity', installing && !!l.activity);
  $('#panel-activity').textContent = l.activity || '';
  show('#panel-download', installing && !!l.download);
  $('#panel-download').textContent = l.download || '';
  show('#panel-elapsed', installing);
  show('#panel-notice', installing && !!l.notice);
  $('#panel-notice').textContent = l.notice || '';
  show('#panel-live-actions', installing);
  $('#panel-abort').disabled = l.cancelling;
  $('#panel-abort').textContent = l.cancelling ? '正在取消…' : (isUn ? '取消卸载' : '取消安装');
  $('#panel-retry').style.display = l.error && l.error.canRetry === false ? 'none' : '';
  show('#panel-diag', !!(l.error && !l.error.cancelled));

  show('#panel-error', l.phase === 'error' || l.phase === 'cancelled');
  if (l.phase === 'error') {
    $('#panel-error-title').textContent = l.error ? l.error.title : (isUn ? '卸载失败' : '安装失败');
    $('#panel-error-detail').textContent = l.error ? l.error.detail : '';
    $('#panel-retry').textContent = '重试';
  } else if (l.phase === 'cancelled') {
    $('#panel-error-title').textContent = isUn ? '已取消卸载' : '已取消安装';
    $('#panel-error-detail').textContent = isUn ? '没有卸完。想继续的时候点"重试"。' : '没有装完。想装的时候点"重新安装"。';
    $('#panel-retry').textContent = isUn ? '重试卸载' : '重新安装';
    $('#panel-retry').style.display = '';
  }

  const ok = l.phase === 'success';
  show('#panel-success', ok);
  if (ok) {
    if (isUn) {
      $('#panel-success-title').textContent = '🗑️ 已卸载';
      $('#panel-success-version').textContent = '';
      $('#panel-success-usage').innerHTML = `<div class="guide-title">接下来</div><p class="hint">「${esc(a.name)}」已经从电脑里移除。以后想用，回到卡片点"立即安装"就行。</p>`;
      show('#panel-launch', false);
      show('#panel-login', false);
    } else {
      $('#panel-success-title').textContent = '🎉 装好啦！';
      $('#panel-success-version').textContent = l.version ? `版本：${l.version}` : '';
      const steps = (a.usage || []).map((s) => `<li>${esc(s)}</li>`).join('');
      let hint = '';
      if (a.login === 'no') hint = '<p class="hint warn">检测到你还没登录：第一次打开会提示登录，按提示做就行。</p>';
      else if (!a.hasLoginCheck && a.loginCommand) hint = '<p class="hint">第一次打开一般会提示登录，按提示做就行。</p>';
      $('#panel-success-usage').innerHTML = `<div class="guide-title">接下来怎么用</div><ol class="usage">${steps}</ol>${hint}`;
      show('#panel-launch', true);
      show('#panel-login', !!a.loginCommand);
    }
  }
  if (installing) startElapsed(); else stopElapsed();
}

function onProgress(ev) {
  const l = live[ev.id] || (live[ev.id] = newLive());
  switch (ev.type) {
    case 'step-start':
      if (ev.index === 0) { l.steps = []; l.startedAt = Date.now(); l.phase = 'installing'; l.error = null; l.activity = ''; l.download = ''; l.notice = ''; }
      l.steps[ev.index] = { label: ev.label, state: 'doing' };
      break;
    case 'step-done':
      if (l.steps[ev.index]) l.steps[ev.index].state = 'done';
      l.activity = '';
      l.download = '';
      break;
    case 'step-failed':
      if (l.steps[ev.index]) l.steps[ev.index].state = 'fail';
      if (!(ev.error && ev.error.cancelled)) { l.phase = 'error'; l.error = ev.error || null; }
      break;
    case 'download':
      l.download = ev.total ? `下载中 ${(ev.got / 1048576).toFixed(1)} / ${(ev.total / 1048576).toFixed(1)} MB` : `下载中 ${(ev.got / 1048576).toFixed(1)} MB`;
      break;
    case 'activity':
      l.activity = ev.text;
      break;
    case 'notice':
      l.notice = ev.message;
      break;
    case 'verify':
      l.steps[l.steps.length] = { label: ev.label || '验证安装', state: 'doing' };
      break;
    case 'install-success':
      if (l.steps.length) l.steps[l.steps.length - 1].state = 'done';
      l.phase = 'success';
      l.version = ev.version || null;
      l.cancelling = false;
      break;
    case 'install-failed':
      l.phase = 'error';
      l.error = ev.error || null;
      l.cancelling = false;
      break;
    case 'install-cancelled':
      l.phase = 'cancelled';
      l.cancelling = false;
      break;
    case 'uninstall-success':
      if (l.steps.length) l.steps[l.steps.length - 1].state = 'done';
      l.phase = 'success';
      l.version = null;
      l.cancelling = false;
      break;
    case 'uninstall-failed':
      l.phase = 'error';
      l.error = ev.error || null;
      l.cancelling = false;
      break;
    case 'uninstall-cancelled':
      l.phase = 'cancelled';
      l.cancelling = false;
      break;
    default:
      break;
  }
  if (panelId === ev.id) renderPanel();
}

// ---------- 怎么用 ----------
function openUsage(a) {
  usageId = a.id;
  const steps = (a.usage || []).map((s) => `<li>${esc(s)}</li>`).join('');
  $('#usage-title').textContent = `${a.name} 怎么用`;
  $('#usage-body').innerHTML = `
    <div class="kv"><span>需要的账号</span><b>${esc(a.account)}</b></div>
    <div class="kv"><span>启动命令</span><code>${esc(a.launch)}</code></div>
    <ol class="usage">${steps}</ol>
    ${a.loginGuide ? `<p class="hint">登录：${esc(a.loginGuide)}</p>` : ''}`;
  show('#usage-login', !!a.loginCommand);
  show('#usage-backdrop', true);
}

// ---------- 卸载确认 ----------
function openConfirm(a) {
  confirmId = a.id;
  $('#confirm-title').textContent = `卸载 ${a.name}？`;
  $('#confirm-text').textContent = `卸载后「${a.name}」会从电脑里移除，命令不能再用了。以后想用，随时可以重新安装。`;
  show('#confirm-backdrop', true);
}
function closeConfirm() {
  confirmId = null;
  show('#confirm-backdrop', false);
}

// ---------- 电脑体检 ----------
async function runDiag() {
  const btn = $('#diag-run');
  btn.disabled = true;
  btn.textContent = '体检中…（约 10 秒）';
  $('#diag-list').innerHTML = '<div class="diag-pending"><span class="spinner"></span> 正在检查，请稍等</div>';
  $('#diag-copy').disabled = true;
  const res = await window.butler.diagnose();
  btn.disabled = false;
  btn.textContent = '重新体检';
  diagText = res.text || '';
  $('#diag-copy').disabled = !diagText;
  const mark = { ok: '✅', warn: '⚠️', fail: '❌', info: 'ℹ️' };
  $('#diag-list').innerHTML = (res.checks || []).length
    ? res.checks.map((c) => `<div class="diag-row ${c.level}"><span class="diag-mark">${mark[c.level] || '•'}</span><span><div>${esc(c.summary)}</div>${c.detail ? `<div class="diag-detail">${esc(c.detail)}</div>` : ''}</span></div>`).join('')
    : `<div class="diag-row fail"><span class="diag-mark">❌</span><span>${esc(diagText || '体检没跑完')}</span></div>`;
}

function openDiag() {
  show('#diag-backdrop', true);
  if (!$('#diag-list .diag-row')) runDiag();
}

// ---------- 事件 ----------
document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-chip]');
  if (chip) { view.chip = chip.dataset.chip; renderChips(); render(); return; }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const a = byId(btn.dataset.id);
  const id = btn.dataset.id;
  switch (btn.dataset.act) {
    case 'install':
    case 'reinstall':
      e.preventDefault();
      if (!a) break;
      live[id] = newLive('install');
      openPanel(a, a.status === 'ready' ? `重新安装 ${a.name}` : `安装 ${a.name}`);
      window.butler.installAgent(id);
      break;
    case 'upgrade':
      e.preventDefault();
      if (!a) break;
      live[id] = newLive('install');
      openPanel(a, `升级 ${a.name}`);
      window.butler.installAgent(id);
      break;
    case 'uninstall':
      e.preventDefault();
      if (a && a.canUninstall) openConfirm(a);
      break;
    case 'progress':
      if (a && live[id]) openPanel(a);
      break;
    case 'launch':
      window.butler.launchAgent(id);
      break;
    case 'login':
      window.butler.loginAgent(id);
      break;
    case 'usage':
      e.preventDefault();
      if (a) openUsage(a);
      break;
    case 'log':
      window.butler.openLog(id);
      break;
    case 'home':
      e.preventDefault();
      if (a && a.homepage) window.butler.openExternal(a.homepage);
      break;
    case 'diag':
      openDiag();
      break;
    default:
      break;
  }
});

$('#panel-abort').addEventListener('click', () => {
  if (!panelId) return;
  live[panelId].cancelling = true;
  renderPanel();
  window.butler.cancelInstall();
});
$('#panel-retry').addEventListener('click', () => {
  if (!panelId) return;
  const a = byId(panelId);
  const id = panelId;
  if (!a) return;
  const mode = live[id] && live[id].mode === 'uninstall' ? 'uninstall' : 'install';
  live[id] = newLive(mode);
  openPanel(a, mode === 'uninstall' ? `卸载 ${a.name}` : `安装 ${a.name}`);
  if (mode === 'uninstall') window.butler.uninstallAgent(id);
  else window.butler.installAgent(id);
});
$('#confirm-ok').addEventListener('click', () => {
  const id = confirmId;
  closeConfirm();
  const a = id && byId(id);
  if (!a) return;
  live[id] = newLive('uninstall');
  openPanel(a, `卸载 ${a.name}`);
  window.butler.uninstallAgent(id);
});
$('#confirm-cancel').addEventListener('click', closeConfirm);
$('#confirm-x').addEventListener('click', closeConfirm);
$('#panel-log').addEventListener('click', () => panelId && window.butler.openLog(panelId));
$('#panel-log-live').addEventListener('click', () => panelId && window.butler.openLog(panelId));
$('#panel-diag').addEventListener('click', openDiag);
$('#panel-close').addEventListener('click', closePanel);
$('#panel-done').addEventListener('click', closePanel);
$('#panel-launch').addEventListener('click', () => { if (panelId) { window.butler.launchAgent(panelId); closePanel(); } });
$('#panel-login').addEventListener('click', () => { if (panelId) window.butler.loginAgent(panelId); });

$('#usage-close').addEventListener('click', () => show('#usage-backdrop', false));
$('#usage-launch').addEventListener('click', () => { if (usageId) { window.butler.launchAgent(usageId); show('#usage-backdrop', false); } });
$('#usage-login').addEventListener('click', () => { if (usageId) window.butler.loginAgent(usageId); });

$('#diag-close').addEventListener('click', () => show('#diag-backdrop', false));
$('#diag-run').addEventListener('click', runDiag);
// 顶部常驻的"电脑体检"入口（安装失败面板里的入口是上面的 #panel-diag）
$('#diag-btn').addEventListener('click', openDiag);
$('#diag-copy').addEventListener('click', async () => {
  const ok = await window.butler.copyText(diagText);
  const b = $('#diag-copy');
  const old = b.textContent;
  b.textContent = ok && ok.ok ? '已复制 ✓' : '复制失败';
  setTimeout(() => { b.textContent = old; }, 1800);
});

$('#refresh-btn').addEventListener('click', async () => {
  const b = $('#refresh-btn');
  b.disabled = true;
  b.textContent = '检测中…';
  await window.butler.refresh();
  agents = await window.butler.listAgents();
  render();
  b.disabled = false;
  b.textContent = '🔄 重新检测';
});

$('#search').addEventListener('input', (e) => { view.q = e.target.value; render(); });
$('#banner-close').addEventListener('click', () => {
  $('#banner').classList.add('hidden');
  try { localStorage.setItem('banner-dismissed', '1'); } catch { /* 隐私模式下存不了就算了 */ }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#about-backdrop').classList.contains('hidden')) return show('#about-backdrop', false);
  if (!$('#confirm-backdrop').classList.contains('hidden')) return closeConfirm();
  if (!$('#diag-backdrop').classList.contains('hidden')) return show('#diag-backdrop', false);
  if (!$('#usage-backdrop').classList.contains('hidden')) return show('#usage-backdrop', false);
  if (!$('#panel-backdrop').classList.contains('hidden')) closePanel();
});

// ---------- 公告/推广位 + 自更新提示 + 底部链接（内容全部来自网站后台，改 JSON 即实时生效） ----------
const noticeDismissed = (id) => { try { return localStorage.getItem('notice-dismissed-' + id) === '1'; } catch { return false; } };
const dismissNotice = (id) => { try { localStorage.setItem('notice-dismissed-' + id, '1'); } catch { /* 存不了就算了 */ } };

function showNotice(n) {
  if (!n || noticeDismissed(n.id)) return;
  const slot = $('#notice-slot');
  const promo = n.kind === 'promo' ? '<span class="promo-tag">推广</span>' : '';
  const close = '<button class="nb-close" aria-label="关闭">✕</button>';
  const btn = n.url ? `<button class="nb-btn" data-nb-url="${esc(n.url)}">${esc(n.button || '查看')}</button>` : '';
  // 图片广告（联盟海报等）：整卡居中、图片可点，带推广角标和关闭
  if (n.image) {
    const img = n.url
      ? `<a href="#" data-nb-url="${esc(n.url)}"><img class="np-img" alt="${esc(n.title)}" src="${n.image}"></a>`
      : `<img class="np-img" alt="${esc(n.title)}" src="${n.image}">`;
    slot.innerHTML = `<div class="notice-bar notice-poster"><div class="nb-top">${promo}${close}</div>${img}<div class="nb-title">${esc(n.title)}</div><div class="nb-text">${esc(n.text)}</div>${btn}</div>`;
  } else {
    slot.innerHTML = `<div class="notice-bar">${promo}<span class="nb-title">${esc(n.title)}</span><span class="nb-text">${esc(n.text)}</span>${btn}${close}</div>`;
  }
  slot.querySelector('.nb-close').addEventListener('click', () => { dismissNotice(n.id); slot.innerHTML = ''; });
  slot.querySelectorAll('[data-nb-url]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); window.butler.openExternal(el.dataset.nbUrl); }));
}

function showUpdate(u) {
  if (!u) return;
  const slot = $('#notice-slot');
  const bar = document.createElement('div');
  bar.className = 'notice-bar';
  bar.innerHTML = '<span class="update-tag">新版本</span><span class="nb-title"></span><span class="nb-text"></span><button class="nb-btn">下载新版</button>';
  bar.querySelector('.nb-title').textContent = `发现新版本 ${u.version}`;
  bar.querySelector('.nb-text').textContent = u.notes || '建议更新到最新版';
  bar.querySelector('.nb-btn').addEventListener('click', () => window.butler.openExternal(u.url));
  slot.appendChild(bar);
}

function showFooterLinks(websiteUrl) {
  if (websiteUrl) {
    const a = document.createElement('span');
    a.className = 'foot-link';
    a.textContent = '🌐 官网 / 下载最新版';
    a.addEventListener('click', () => window.butler.openExternal(websiteUrl));
    $('#foot-website').appendChild(a);
  }
  const t = document.createElement('span');
  t.className = 'foot-toggle';
  const render = () => {
    let on = false;
    try { on = localStorage.getItem('stats-optin') === '1'; } catch { /* 隐私模式 */ }
    t.textContent = on ? '匿名统计：已开启' : '匿名统计：已关闭';
  };
  render();
  t.title = '匿名统计只发送软件版本和系统类型，不含任何个人信息。默认关闭。';
  t.addEventListener('click', () => {
    let on = false;
    try { on = localStorage.getItem('stats-optin') === '1'; } catch { /* 隐私模式 */ }
    const next = on ? '0' : '1';
    try { localStorage.setItem('stats-optin', next); } catch { return; }
    render();
    if (next === '1') window.butler.statsPing();
  });
  $('#foot-stats').appendChild(t);
}

// ---------- 关于（署名 + 免责 + 公众号二维码联动） ----------
async function openAbout() {
  show('#about-backdrop', true);
  const a = await window.butler.about().catch(() => null);
  if (!a) return;
  $('#about-version').textContent = `版本 v${a.version} · 内测版 · 免费`;
  const qrImg = $('#about-qr-img');
  if (a.qrDataUrl) qrImg.innerHTML = `<img alt="公众号二维码" src="${a.qrDataUrl}">`;
  else qrImg.innerHTML = '<span class="about-qr-placeholder">二维码还没上传<br>（站长把 qr-gzh.png<br>传到网站即可显示）</span>';
  const openSite = () => { const u = 'https://ai.whzr.cn/download/'; window.butler.openExternal(u); };
  $('#about-website-btn').addEventListener('click', openSite);
  $('#about-website').addEventListener('click', (e) => { e.preventDefault(); openSite(); });
}

$('#foot-about').addEventListener('click', openAbout);
$('#about-close').addEventListener('click', () => show('#about-backdrop', false));

// ---------- 启动 ----------
(async function init() {
  try { if (!localStorage.getItem('banner-dismissed')) show('#banner', true); } catch { show('#banner', true); }
  renderChips();
  agents = await window.butler.listAgents();
  render();
  window.butler.onState((st) => {
    const i = agents.findIndex((a) => a.id === st.id);
    if (i > -1) agents[i] = { ...agents[i], ...st };
    render();
    if (panelId === st.id && live[panelId] && live[panelId].phase === 'success') renderPanel();
  });
  // 远程配方目录拉取成功后整体替换（网站上新智能体不用等软件发版）
  window.butler.onCatalogReplaced?.((list) => {
    if (Array.isArray(list) && list.length) { agents = list; render(); }
  });
  window.butler.onProgress(onProgress);
  // 公告/推广位 + 新版本提示（网站后台改 JSON 即实时生效）
  try {
    const info = await window.butler.remoteInfo();
    showFooterLinks(info && info.websiteUrl);
    showNotice(info && info.notice);
    showUpdate(info && info.update);
  } catch { /* 远程内容全部失败时静默，不影响使用 */ }
})();
