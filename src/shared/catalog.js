// 界面的纯逻辑（筛选、排序、状态文案）。浏览器和 Node 都能加载，方便单测。
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.ButlerCatalog = m;
}(typeof self !== 'undefined' ? self : this, function () {
  const REGION = {
    cn: { text: '国内直连可用', cls: 'r-cn' },
    global: { text: '需要国际网络', cls: 'r-global' },
    any: { text: '看接的模型', cls: 'r-any' },
  };

  const CHIPS = [
    { id: 'all', text: '全部' },
    { id: 'featured', text: '⭐ 推荐' },
    { id: 'easy', text: '新手入门' },
    { id: 'cn', text: '国内直连' },
    { id: 'free', text: '有免费额度' },
    { id: 'desktop', text: '🖥️ 桌面软件' },
    { id: 'installed', text: '已安装' },
  ];

  const isFree = (a) => a.free === true || a.free === 'limited';

  function freeLabel(free) {
    if (free === true) return { text: '有免费额度', cls: 'f-yes' };
    if (free === 'limited') return { text: '有免费试用', cls: 'f-yes' };
    if (free === false) return { text: '需要付费', cls: 'f-no' };
    return null;
  }

  function matchesChip(a, chip) {
    switch (chip) {
      case 'featured': return !!a.featured;
      case 'easy': return a.difficulty === '入门';
      case 'cn': return a.region === 'cn';
      case 'free': return isFree(a);
      case 'desktop': return a.type === 'app';
      case 'installed': return a.status === 'ready';
      default: return true;
    }
  }

  function filterAgents(agents, { q = '', chip = 'all' } = {}) {
    const kw = String(q || '').trim().toLowerCase();
    return agents.filter((a) => {
      if (!matchesChip(a, chip)) return false;
      if (!kw) return true;
      return [a.name, a.vendor, a.tagline, a.account, a.id].some((s) => String(s || '').toLowerCase().includes(kw));
    });
  }

  // 排序：推荐位 → 入门 → 国内直连 → 配方自带的 order → 名称
  function sortAgents(agents) {
    const score = (a) => (a.featured ? 4 : 0) + (a.difficulty === '入门' ? 2 : 0) + (a.region === 'cn' ? 1 : 0);
    return [...agents].sort((a, b) => (score(b) - score(a)) || ((a.order || 100) - (b.order || 100)) || String(a.name).localeCompare(String(b.name), 'zh-CN'));
  }

  function statusLabel(a) {
    switch (a.status) {
      case 'not_installed': return { text: '未安装', cls: 'st-none' };
      case 'installing': return { text: '安装中…', cls: 'st-doing' };
      case 'uninstalling': return { text: '卸载中…', cls: 'st-doing' };
      case 'failed': return { text: '安装失败', cls: 'st-fail' };
      case 'ready':
        if (a.login === 'yes') return { text: '已安装 · 已登录 ✅', cls: 'st-ok' };
        if (a.login === 'no') return { text: '已安装 · 还没登录', cls: 'st-config' };
        return { text: '已安装 ✅', cls: 'st-ok' };
      default: return { text: '检测中…', cls: 'st-checking' };
    }
  }

  const escapeHTML = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  return { REGION, CHIPS, freeLabel, filterAgents, sortAgents, statusLabel, isFree, escapeHTML };
}));
