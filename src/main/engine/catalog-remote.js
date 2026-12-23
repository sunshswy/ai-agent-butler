// 远程配方目录：网站部署后把地址填进来（或环境变量 BUTLER_CATALOG_URL），软件启动时拉一次。
// 好处：上新智能体、改下载地址不用重新打包发版，网站上一改、所有用户下次打开就生效。
// 拉不到或格式不对就整体忽略、继续用内置配方——网络差不能让软件打不开。
const { validateRecipe } = require('./recipes');

// 解析并校验远程目录 JSON：{ version: '日期或版本', recipes: [cli 配方], apps: [桌面软件导航卡] }
// 类型由所在数组决定（recipes=cli、apps=app），条目里写不写 type 都以数组为准。
// 键存在但不是数组、任何一项不合法 → 整体返回 null（拒绝半份坏目录）。
function parseRemoteCatalog(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (typeof data.version !== 'string' || !data.version.trim()) return null;
  // 键存在但不是数组 = 网站配错了，整体拒绝；键不存在 = 网站没分这个列表，按空处理
  if (('recipes' in data && !Array.isArray(data.recipes)) || ('apps' in data && !Array.isArray(data.apps))) return null;
  const hasRecipes = Array.isArray(data.recipes);
  const hasApps = Array.isArray(data.apps);
  if (!hasRecipes && !hasApps) return null;
  const recipes = (hasRecipes ? data.recipes : []).map((r) => ({ ...r, type: 'cli' }));
  const apps = (hasApps ? data.apps : []).map((r) => ({ ...r, type: 'app' }));
  if (!recipes.length && !apps.length) return null; // 两个列表都空说明网站配错了，不能把软件清空
  const seen = new Set();
  for (const r of [...recipes, ...apps]) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || !r.id || seen.has(r.id)) return null;
    seen.add(r.id);
    if (validateRecipe(r).length) return null;
  }
  return { version: data.version.trim(), recipes, apps };
}

module.exports = { parseRemoteCatalog };
