// 远程内容通道：公告/推广位 + 管家自更新（纯解析函数，方便单测）。
// 设计原则：任何字段不合法 → 整体返回 null，界面就当没有这条内容；
// URL 一律只接受 https；广告内容永远由用户主动关闭，不做任何自动行为。
const { parseVersion, cmp } = require('./nodeversion');

// 公告/推广位：{ id, enabled, kind: 'info'|'promo', title, text, url?, tag? }
// kind='promo' 是商业推广，界面必须显示"推广"角标（合规要求）
function parseNotice(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!data.id || typeof data.id !== 'string' || data.id.length > 100) return null;
  if (data.enabled !== true) return null; // 关闭/缺省 = 不展示
  if (data.kind !== 'info' && data.kind !== 'promo') return null;
  if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 60) return null;
  if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 200) return null;
  if (data.url !== undefined && (typeof data.url !== 'string' || !/^https:\/\//.test(data.url))) return null;
  if (data.button !== undefined && (typeof data.button !== 'string' || data.button.length > 12)) return null;
  if (data.imageUrl !== undefined && (typeof data.imageUrl !== 'string' || !/^https:\/\//.test(data.imageUrl))) return null;
  return {
    id: data.id,
    enabled: true,
    kind: data.kind,
    title: data.title.trim(),
    text: data.text.trim(),
    url: data.url || null,
    button: (typeof data.button === 'string' && data.button.trim()) || (data.url ? '查看' : null),
    imageUrl: data.imageUrl || null,
  };
}

// 管家自更新：{ version, url, notes? } —— 本地版本旧才返回内容，否则 null。
// 版本号必须是纯 x.y.z（带 v 前缀、beta 后缀都拒绝，配置文件里不允许花活）
function parseAppUpdate(text, currentVersion) {
  let data;
  try { data = JSON.parse(String(text)); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!/^\d+\.\d+\.\d+$/.test(String(data.version || '').trim())) return null;
  const remote = parseVersion(data.version);
  if (!remote) return null;
  if (typeof data.url !== 'string' || !/^https:\/\//.test(data.url)) return null;
  if (data.notes !== undefined && (typeof data.notes !== 'string' || data.notes.length > 300)) return null;
  const local = parseVersion(currentVersion);
  if (!local || cmp(remote, local) <= 0) return null; // 相同或更旧都不提示
  return { version: remote.raw, url: data.url, notes: data.notes || '' };
}

module.exports = { parseNotice, parseAppUpdate };
