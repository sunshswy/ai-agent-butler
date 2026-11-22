// 报错 → 人话翻译。RULES 顺序即优先级，先中先得。
// 设计原则：小白看不懂 exit code 和堆栈，只告诉他"发生了什么 + 该点哪个按钮"。
const RULES = [
  { re: /ENOENT|not recognized|无法将.*项.*识别|is not recognized/i, title: '没找到需要的程序', detail: '依赖可能没装上。点"重试"我会重新检测环境再装一遍。', canRetry: true },
  { re: /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network|getaddrinfo/i, title: '网络连不上', detail: '可能是网络不稳定，或者要访问的网站暂时连不上。检查网络后点"重试"。', canRetry: true },
  { re: /EACCES|EPERM|权限|Access is denied|管理员/i, title: '权限不够', detail: '需要管理员权限。点"重试"，弹出授权窗口时请点"是"。', canRetry: true },
  { re: /1602|canceled|cancelled|用户取消/i, title: '你取消了安装', detail: '刚才那个弹窗点了"否"或"取消"。点"重试"再来一次，这次记得点"是"。', canRetry: true },
  { re: /E404|404 Not Found|not in registry|Not Found/i, title: '没找到这个安装包', detail: '可能是软件源的问题。点"重试"换个源再试试。', canRetry: true },
  { re: /磁盘空间|ENOSPC|insufficient space/i, title: '磁盘空间不够了', detail: '你的电脑存储快满了，先清理出几个 GB 再点"重试"。', canRetry: true },
];

// 返回 null 表示"不算失败"（如 msiexec 3010 = 装完需要重启，视为成功）
function translate({ code, stderr = '', stdout = '', kind = '' }) {
  if (code === 3010) return null;
  const text = `${stderr}\n${stdout}\nexit:${code}`;
  for (const r of RULES) {
    if (r.re.test(text)) return { title: r.title, detail: r.detail, canRetry: r.canRetry, code };
  }
  return {
    title: '安装出了点问题',
    detail: `安装程序退出码 ${code}，没有匹配到已知原因。点"重试"再试一次；还不行就点"查看日志"，把日志发给别人帮忙看看。`,
    canRetry: true, code,
  };
}

module.exports = { translate, RULES };
