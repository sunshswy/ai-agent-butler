// 联网层默认实现（Node https，不依赖 Electron）。
// 主进程会用 Electron net.fetch 版本替换它，以跟随系统代理；单测和纯 Node 环境用这里的实现。
// 约定：抛出的 Error 带 code（如 ECONNRESET / ETIMEDOUT / ENOTFOUND / HTTP_404），供错误翻译使用。
const https = require('https');
const fs = require('fs');

function httpError(status, url) {
  const e = new Error(`HTTP ${status}: ${url}`);
  e.code = `HTTP_${status}`;
  return e;
}

// 跟随跳转，只接受 200；返回原始响应流
function httpsGet(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(httpsGet(new URL(res.headers.location, url).href, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(httpError(res.statusCode, url)); }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(Object.assign(new Error(`连接超时: ${url}`), { code: 'ETIMEDOUT' })));
  });
}

// 只读文本（校验文件、版本索引、安装脚本预检），最多读 maxBytes，防止把大文件读进内存
async function fetchText(url, { timeoutMs = 20000, maxBytes = 2 * 1024 * 1024 } = {}) {
  const res = await httpsGet(url);
  return new Promise((ok, no) => {
    let s = '';
    const timer = setTimeout(() => { res.destroy(); no(Object.assign(new Error(`读取超时: ${url}`), { code: 'ETIMEDOUT' })); }, timeoutMs);
    res.setEncoding('utf8');
    res.on('data', (d) => { if (s.length < maxBytes) s += d; });
    res.on('end', () => { clearTimeout(timer); ok(s); });
    res.on('error', (e) => { clearTimeout(timer); no(e); });
  });
}

async function downloadFile(url, dest, { onProgress, signal } = {}) {
  const res = await httpsGet(url);
  const total = +res.headers['content-length'] || 0;
  let got = 0;
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { res.destroy(); return reject(Object.assign(new Error('已取消'), { code: 'ABORT_ERR' })); }
    const out = fs.createWriteStream(dest);
    const onAbort = () => { res.destroy(); out.destroy(); reject(Object.assign(new Error('已取消'), { code: 'ABORT_ERR' })); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const done = (fn) => (x) => { if (signal) signal.removeEventListener('abort', onAbort); fn(x); };
    res.on('data', (c) => { got += c.length; if (onProgress) onProgress(got, total); });
    res.on('error', done(reject));
    out.on('error', done(reject));
    out.on('finish', () => out.close(() => done(resolve)(dest)));
    res.pipe(out);
  });
}

// 可达性探测：只看能不能在限时内拿到任何响应，不读内容
function probeUrl(url, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve({ ...r, ms: Date.now() - t0 }); } };
    const req = https.get(url, (res) => { res.resume(); finish({ ok: true, status: res.statusCode }); });
    req.on('error', (e) => finish({ ok: false, error: e.code || e.message }));
    req.setTimeout(timeoutMs, () => { req.destroy(); finish({ ok: false, error: 'TIMEOUT' }); });
  });
}

module.exports = { httpsGet, fetchText, downloadFile, probeUrl };
