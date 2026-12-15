// 报错 → 人话翻译。RULES 顺序即优先级，先中先得。
// 设计原则：小白看不懂 exit code 和堆栈，只告诉他"发生了什么 + 该点哪个按钮"。
const RULES = [
  { key: 'notfound', re: /ENOENT|not recognized|无法将.*项.*识别|is not recognized|不是内部或外部命令|9009/i, title: '没找到需要的程序', detail: '依赖可能没装上。点"重试"我会重新检测环境再装一遍。', canRetry: true },
  // 注意把 Chromium/Electron 联网层的报错（net::ERR_xxx）和超时也算进来：
  // 预检、下载走的是 net.fetch，它抛出来的不是 Node 的 ETIMEDOUT/ENOTFOUND
  { key: 'network', re: /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network|getaddrinfo|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_INTERNET_DISCONNECTED|ERR_PROXY|ERR_TIMED_OUT|net::ERR|TimeoutError|operation was aborted due to timeout|ERR_FAILED/i, title: '网络连不上', detail: '可能是网络不稳定，或者要访问的网站暂时连不上。检查网络后点"重试"。', canRetry: true },
  {
    key: 'perm', re: /EACCES|EPERM|权限|Access is denied|管理员|EBUSY|resource busy/i, title: '权限不够或文件被占用', canRetry: true,
    detail: {
      win: '可能是权限不足或刚才的安装没结束就重试了。点"重试"，弹出授权窗口时点"是"；连续失败就重启一下电脑再试。',
      mac: '可能是写入权限不足，或刚才的安装还没结束。点"重试"；连续失败就重启一下电脑再试。',
    },
  },
  { key: 'cancel', re: /1602|canceled|cancelled|用户取消/i, title: '你取消了安装', detail: '刚才那个弹窗点了"否"或"取消"。点"重试"再来一次，这次记得点"是"。', canRetry: true },
  { key: 'notfound404', re: /E404|\b404\b|not in registry|Not Found/i, title: '没找到这个安装包', detail: '可能是软件源的问题。点"重试"我会自动换个源再试。', canRetry: true },
  { key: 'server', re: /HTTP_?5\d\d|502 Bad Gateway|503 Service|504 Gateway/i, title: '对方服务器暂时出问题', detail: '不是你电脑的问题，是对方的网站暂时不稳定。过几分钟点"重试"就好。', canRetry: true },
  { key: 'tls', re: /unable to verify the first certificate|self[- ]signed certificate|CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SSL routines/i, title: '安全连接被拦截', detail: '网络里有东西（公司网关、安全软件、代理）拦截了加密连接。换个网络后点"重试"。', canRetry: true },
  { key: 'disk', re: /磁盘空间|ENOSPC|insufficient space/i, title: '磁盘空间不够了', detail: '你的电脑存储快满了，先清理出几个 GB 再点"重试"。', canRetry: true },
];

// 返回 null 表示"不算失败"（如 msiexec 3010 = 装完需要重启，视为成功）
function translate({ code, stderr = '', stdout = '', kind = '', platform = 'win32' }) {
  if (code === 3010) return null;
  const text = `${stderr}\n${stdout}\nexit:${code}`;
  for (const r of RULES) {
    if (r.re.test(text)) {
      // platform 传入的是 process.platform 值（win32/darwin），文案键统一用 win/mac
      const plat = platform === 'darwin' ? 'mac' : 'win';
      const detail = typeof r.detail === 'string' ? r.detail : (r.detail[plat] || r.detail.win);
      return { title: r.title, detail, canRetry: r.canRetry, code };
    }
  }
  // 没有退出码（联网失败、下载被中断等）时不能说"退出码 null"——小白看不懂
  const reason = code === null || code === undefined ? '安装程序中途停下了' : `安装程序退出码 ${code}`;
  return {
    title: '安装出了点问题',
    detail: `${reason}，没有匹配到已知原因。点"重试"再试一次；还不行就点"查看日志"，把日志发给别人帮忙看看。`,
    canRetry: true, code,
  };
}

module.exports = { translate, RULES };
