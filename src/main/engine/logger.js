// 安装日志落盘。出问题时用户点"查看日志"能直接定位文件。
// 注意：日志里可能经过 npm 输出，禁止把用户 Key/token 写进来（配方层保证）。
const fs = require('fs');
const path = require('path');

const files = {}; // agentId -> 最近一次日志文件路径

function createLogger(userDataDir, agentId) {
  const dir = path.join(userDataDir, 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const t = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `${agentId}-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}.log`;
  const file = path.join(dir, name);
  files[agentId] = file;
  return {
    file,
    log: (line) => { try { fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`); } catch { /* 日志失败不阻断安装 */ } },
  };
}

createLogger.lastFile = (id) => files[id] || null;

module.exports = { createLogger };
