// GUI 端到端：点 Gemini 立即安装 → 轮询面板直到成功/失败。用完即删。
const id = process.argv[2];
const agentId = process.argv[3] || 'gemini-cli';
const ws = new WebSocket(`ws://127.0.0.1:19222/devtools/page/${id}`);
let seq = 1;
const pending = new Map();
function evalJS(expr) {
  return new Promise((res) => {
    const mid = seq++;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } }));
  });
}
function snapshot(agentId) {
  return evalJS(`(function(){
    const card = document.querySelector('[data-card="${agentId}"]');
    const panel = document.getElementById('panel-backdrop');
    return JSON.stringify({
      badge: card ? card.querySelector('.badge').textContent : null,
      panelOpen: panel && !panel.classList.contains('hidden'),
      steps: [...document.querySelectorAll('#panel-steps li')].map(li => li.className.replace(/\\s+/g,'-') + ':' + li.textContent.trim().slice(0,40)),
      download: document.getElementById('panel-download').textContent,
      notice: document.getElementById('panel-notice').textContent,
      errTitle: document.getElementById('panel-error').classList.contains('hidden') ? null : document.getElementById('panel-error-title').textContent,
      errDetail: document.getElementById('panel-error').classList.contains('hidden') ? null : document.getElementById('panel-error-detail').textContent.slice(0,120),
      success: !document.getElementById('panel-success').classList.contains('hidden'),
      successVer: document.getElementById('panel-success-version').textContent,
      loginBtn: !document.getElementById('panel-login').classList.contains('hidden')
    });
  })()`);
}
ws.onopen = async () => {
  const r1 = (await evalJS(`document.querySelector('[data-act="install"][data-id="${agentId}"]').click(); 'clicked'`)).result.result.value;
  console.log('[click]', r1);
  const t0 = Date.now();
  const timer = setInterval(async () => {
    const raw = (await snapshot(agentId)).result.result.value;
    const s = JSON.parse(raw);
    console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, JSON.stringify({ badge: s.badge, steps: s.steps, dl: s.download, err: s.errTitle, ok: s.success }));
    if (s.success || s.errTitle || Date.now() - t0 > 480000) {
      console.log('FINAL:', raw);
      process.exit(s.success ? 0 : 2);
    }
  }, 8000);
};
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
setTimeout(() => { console.error('ws timeout'); process.exit(1); }, 500000);
