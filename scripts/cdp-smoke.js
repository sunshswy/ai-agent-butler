// CDP 冒烟检查：读卡片 DOM 与状态徽章。用完即删。
const id = process.argv[2];
const ws = new WebSocket(`ws://127.0.0.1:19222/devtools/page/${id}`);
const expr = `
  JSON.stringify({
    cards: document.querySelectorAll('.card').length,
    banner: !document.getElementById('banner').classList.contains('hidden'),
    items: [...document.querySelectorAll('.card')].map(c => ({
      name: c.querySelector('h2').textContent.trim().split(' ')[0],
      badge: c.querySelector('.badge').textContent,
      button: (c.querySelector('.actions button') || {}).textContent || '(ready)'
    })),
    bodyText: document.body.innerText.slice(0, 600)
  })
`;
ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } }));
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id === 1) {
    console.log(d.result.result.value);
    process.exit(0);
  }
};
setTimeout(() => { console.error('CDP timeout'); process.exit(1); }, 15000);
