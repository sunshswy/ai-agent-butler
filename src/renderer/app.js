// 渲染进程：纯展示 + 发指令，没有业务逻辑（业务全在主进程引擎里）。
const $ = (s) => document.querySelector(s);

const BADGE = {
  checking: ['检测中…', 'st-checking'],
  not_installed: ['未安装', 'st-none'],
  installing: ['安装中…', 'st-doing'],
  failed: ['安装失败', 'st-fail'],
  needs_config: ['可使用 · 待登录', 'st-config'],
  ready: ['可以用啦 ✅', 'st-ok'],
};

let agents = [];
let currentId = null;      // 面板当前展示的智能体
let steps = [];            // [{label, state: doing|done|fail}]
let currentAgent = null;   // 面板对应的完整数据（含 hasPostInstall）

// ---------- 卡片渲染 ----------
function badgeHTML(a) {
  const [text, cls] = BADGE[a.status] || BADGE.checking;
  return `<span class="badge ${cls}">${text}</span>`;
}

function actionsHTML(a) {
  switch (a.status) {
    case 'not_installed':
    case 'failed':
      return `<button class="btn primary big" data-act="install" data-id="${a.id}">${a.status === 'failed' ? '重试安装' : '立即安装'}</button>
              ${a.status === 'failed' ? '<button class="btn" data-act="log" data-id="' + a.id + '">查看日志</button>' : ''}`;
    case 'installing':
      return `<button class="btn big" disabled><span class="spinner"></span> 正在安装…</button>`;
    case 'needs_config':
      return `<button class="btn primary big" data-act="login" data-id="${a.id}">去登录 / 重新登录</button>
              <button class="btn" data-act="reinstall" data-id="${a.id}" title="已装也可以覆盖重装">重装</button>`;
    case 'ready':
      return `<div class="ready-line">✅ 装好了${a.version ? '（' + escapeHTML(a.version) + '）' : ''}<a href="#" data-act="home" data-id="${a.id}">官网教程</a>
              <a href="#" data-act="reinstall" data-id="${a.id}">重装</a></div>`;
    default:
      return `<button class="btn big" disabled>检测中…</button>`;
  }
}

function cardHTML(a) {
  return `
  <div class="card" data-card="${a.id}">
    <div class="card-top">
      <span class="icon">${a.icon || '📦'}</span>
      ${badgeHTML(a)}
    </div>
    <h2>${a.name} <span class="diff ${a.difficulty === '入门' ? 'd-easy' : 'd-hard'}">${a.difficulty}</span></h2>
    <p class="tagline">${escapeHTML(a.tagline)}</p>
    <div class="actions">${actionsHTML(a)}</div>
  </div>`;
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  $('#cards').innerHTML = agents.map(cardHTML).join('');
}

// ---------- 安装面板 ----------
function openPanel(a) {
  currentId = a.id;
  currentAgent = a;
  steps = [];
  $('#panel-title').textContent = `安装 ${a.name}`;
  $('#panel-steps').innerHTML = '';
  $('#panel-download').classList.add('hidden');
  $('#panel-notice').classList.add('hidden');
  $('#panel-error').classList.add('hidden');
  $('#panel-success').classList.add('hidden');
  $('#panel-login').classList.add('hidden');
  $('#panel-backdrop').classList.remove('hidden');
}

function closePanel() {
  $('#panel-backdrop').classList.add('hidden');
  currentId = null;
  currentAgent = null;
}

function renderSteps() {
  $('#panel-steps').innerHTML = steps.map((s) => {
    const mark = s.state === 'done' ? '✅' : s.state === 'fail' ? '❌' : '<span class="spinner"></span>';
    return `<li class="${s.state}">${mark} ${escapeHTML(s.label)}</li>`;
  }).join('');
}

function onProgress(ev) {
  if (!currentId || ev.id !== currentId) return;
  if (ev.type === 'step-start') {
    if (ev.index === 0) steps = [];
    steps[ev.index] = { label: ev.label, state: 'doing' };
    renderSteps();
    $('#panel-retry').style.display = '';
    $('#panel-error').classList.add('hidden');
    $('#panel-success').classList.add('hidden');
  } else if (ev.type === 'step-done') {
    if (steps[ev.index]) steps[ev.index].state = 'done';
    renderSteps();
  } else if (ev.type === 'download') {
    const el = $('#panel-download');
    el.classList.remove('hidden');
    el.textContent = ev.total ? `下载中… ${(ev.got / 1048576).toFixed(1)} / ${(ev.total / 1048576).toFixed(1)} MB` : `下载中… ${(ev.got / 1048576).toFixed(1)} MB`;
  } else if (ev.type === 'notice') {
    const el = $('#panel-notice');
    el.classList.remove('hidden');
    el.textContent = ev.message;
  } else if (ev.type === 'verify') {
    steps[steps.length] = { label: '验证安装…', state: 'doing' };
    renderSteps();
  } else if (ev.type === 'install-success') {
    if (steps.length) steps[steps.length - 1].state = 'done';
    renderSteps();
    $('#panel-download').classList.add('hidden');
    $('#panel-notice').classList.add('hidden');
    $('#panel-success-version').textContent = ev.version ? `版本：${ev.version}` : '';
    $('#panel-success-guide').textContent = currentAgent && currentAgent.hasPostInstall ? '还差最后一步：登录。点下面的按钮，会弹出一个黑色终端窗口，跟着里面的提示做就行。' : '这个智能体不用登录，打开终端输入它的名字就能用了。';
    if (currentAgent && currentAgent.hasPostInstall) $('#panel-login').classList.remove('hidden');
    $('#panel-success').classList.remove('hidden');
  } else if (ev.type === 'step-failed') {
    if (steps[ev.index]) steps[ev.index].state = 'fail';
    renderSteps();
    $('#panel-download').classList.add('hidden');
    $('#panel-error-title').textContent = ev.error ? ev.error.title : '安装失败';
    $('#panel-error-detail').textContent = ev.error ? ev.error.detail : '';
    $('#panel-error').classList.remove('hidden');
  } else if (ev.type === 'install-failed') {
    $('#panel-error-title').textContent = ev.error ? ev.error.title : '安装失败';
    $('#panel-error-detail').textContent = ev.error ? ev.error.detail : '';
    // busy 拒绝这类错误不可重试（重试也是被拒），把重试按钮藏起来
    $('#panel-retry').style.display = ev.error && ev.error.canRetry === false ? 'none' : '';
    $('#panel-error').classList.remove('hidden');
  }
}

// ---------- 事件绑定 ----------
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const a = agents.find((x) => x.id === id);
  switch (btn.dataset.act) {
    case 'install':
      if (a) openPanel(a);
      window.butler.installAgent(id);
      break;
    case 'reinstall':
      e.preventDefault();
      if (a) openPanel(a);
      window.butler.installAgent(id);
      break;
    case 'login':
      window.butler.postInstall(id);
      break;
    case 'log':
      window.butler.openLog(id);
      break;
    case 'home':
      e.preventDefault();
      if (a && a.homepage) window.butler.openExternal(a.homepage);
      break;
    default:
      break;
  }
});

$('#panel-retry').addEventListener('click', () => {
  if (!currentId) return;
  const a = agents.find((x) => x.id === currentId);
  openPanel(a);
  window.butler.installAgent(currentId);
});
$('#panel-log').addEventListener('click', () => currentId && window.butler.openLog(currentId));
$('#panel-cancel').addEventListener('click', closePanel);
$('#panel-close').addEventListener('click', closePanel);
$('#panel-done').addEventListener('click', closePanel);
$('#panel-login').addEventListener('click', () => { if (currentId) window.butler.postInstall(currentId); });
$('#refresh-btn').addEventListener('click', async () => {
  const b = $('#refresh-btn');
  b.disabled = true;
  b.textContent = '检测中…';
  await window.butler.refresh();
  agents = await window.butler.listAgents();
  render();
  b.disabled = false;
  b.textContent = '🔄 重新检测已装的';
});
$('#banner-close').addEventListener('click', () => {
  $('#banner').classList.add('hidden');
  try { localStorage.setItem('banner-dismissed', '1'); } catch {}
});

// ---------- 启动 ----------
(async function init() {
  try { if (!localStorage.getItem('banner-dismissed')) $('#banner').classList.remove('hidden'); } catch { $('#banner').classList.remove('hidden'); }
  agents = await window.butler.listAgents();
  render();
  window.butler.onState((st) => {
    const i = agents.findIndex((a) => a.id === st.id);
    if (i > -1) { agents[i] = { ...agents[i], ...st }; render(); }
  });
  window.butler.onProgress(onProgress);
})();
