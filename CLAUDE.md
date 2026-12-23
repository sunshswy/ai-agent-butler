# CLAUDE.md — AI智能体管家

## 项目定位
给 AI 小白的傻瓜式智能体安装器：Electron 桌面应用（Windows + macOS），点按钮完成环境检测、依赖安装、智能体安装、登录引导。内测阶段，绿色版分发。

## 技术栈约定（不许随意更换）
- Electron + 原生 HTML/CSS/JS（**不上 Vue/React**，内测工具要稳、依赖要少）
- 主进程 CommonJS（`require`），渲染进程普通 `<script>`
- 打包：electron-builder（Windows: portable 绿色版；macOS: dmg 走 GitHub Actions）
- Node 依赖只进 `devDependencies` + Electron 本身，运行时不引第三方框架

## 目录结构约定
```
src/main/           主进程：安装引擎
  engine/           执行器、检测器、错误翻译（核心，必须单元测试）
  preload.js        IPC 安全暴露
src/renderer/       界面（index.html / app.js / style.css）
src/shared/         界面的纯逻辑（筛选、排序、文案），浏览器和 Node 都能加载，方便单测
src/recipes/        安装配方（每智能体一个 .json）
scripts/            打包与 CI 脚本
docs/superpowers/   设计文档与实现计划
website/            承载网站（静态单页：下载 + 智能体/软件导航目录；部署=公开发布，红线需用户确认）
```

## 在线配方目录约定（v0.4.0 起）
- `REMOTE_CATALOG_URL`（src/main/index.js 常量，可用环境变量 `BUTLER_CATALOG_URL` 覆盖）：网站部署后填正式地址
- 远程目录 JSON：`{ version, recipes: [cli 配方], apps: [导航卡] }`，由 engine/catalog-remote.js 校验（类型由所在数组决定，任何一项不合法/键类型错/两个列表都空 → 整体拒绝）
- 拉取失败或目录不合法 → 静默回退内置配方；成功 → 整体替换并通知界面重渲染
- 作用：上新智能体、改下载地址只改网站目录文件，不发新版本

## 配方开发规范（v2，2026-12-15 起；v0.3.0 补升级/卸载；v0.4.0 补桌面软件导航卡）
- 配方分两类（`type` 字段，缺省 `cli`）：
  - `cli` 命令行智能体：管家一键安装/升级/卸载
  - `app` 桌面软件导航卡：管家**不安装、不卸载**，只有"打开官方下载页"按钮（跳官网），必须有 `homepage`（https、**收录前必须实测可达**）和 `vendor`
- 新增智能体**只加 recipes/*.json，不改引擎代码**；引擎不支持的步骤类型才动引擎
- 步骤类型白名单（仅 cli 配方）：
  - 安装/卸载共用：`npm-global` / `download-install` / `script-run` / `command` / `require`（前置检查，缺东西时把"缺什么、怎么补"告诉用户）
  - 只有卸载用：`npm-uninstall`（`npm uninstall -g <包>`）/ `remove-dir`（只能删 `~/xxx` 主目录下的子目录，校验层+执行层双保险）
- 配方必须含：`id/name/tagline/difficulty/region/account/usage.steps/deps/install(按平台)/verify`
  - `region`：`cn` 国内直连 / `global` 需要国际网络 / `any` 看接的模型；`global` 的必须配 `notice` 提醒
  - `account`、`usage.steps`：给小白看的，不写清楚启动就会报错（校验器强制）
  - `free`：有把握才标（`true` / `'limited'` / `false`），没把握就不写，**不许猜**
- 卸载：不写 `uninstall` 时自动对每个 `npm-global` 步骤做 `npm uninstall -g`；脚本安装的（如 Kimi Code）必须在配方里显式写 `uninstall.win/mac`（删安装目录 + 清理 PATH/shell 配置），否则界面不显示卸载入口
- 升级检测：npm 安装的自动查注册表 `/latest`；脚本安装的配 `latestUrl`（https，返回纯文本版本号）；查不到不提示；`app` 导航卡没有版本可查
- Node 版本用 `deps` 精确表达：`{type:'node', minVersion:22}`、`{type:'node', min:'24.16.0', maxMajor:24}`、`{anyOf:[...]}`，以注册表的 `engines` 字段和官方 README 为准
- 包名、版本、命令名**不许凭印象写**：先查注册表（`https://registry.npmmirror.com/<包名>/latest`），再隔离安装跑一遍
- `verify` 命令必须真实可跑；`--version` 退出码不是 0 的工具（如 iFlow）配 `verify.outputPattern`
- 命令里不能出现 ASCII 双引号（Windows cmd 包装的已知限制，有测试守着）
- 用官方脚本的必须配 `preflightUrl`（防地区封锁网页）和 `extraPath`（脚本把命令装到哪了）

## 代码规范
- 注释、README、UI 文案全部中文；变量/函数/命令英文
- 用户可见文案禁止技术黑话，报错必须翻译成人话（见 engine/errors.js 映射表）
- 日志落盘 userData/logs，敏感信息（Key、token）禁止写日志

## 红线（继承全局规则）
- 删除文件/目录、git push、安装全局依赖、公开发布 → 必须先问用户
- 不收集任何用户数据，不内置任何 API Key

## 测试与验收
- engine/ 改动必须过 `npm test`
- 新配方必须实测：`npm install --prefix <临时目录>` 隔离安装，用临时 HOME 跑 `--version` / `--help`，确认命令名、退出码、登录子命令（**装全局依赖是红线，不自己做**）；真正的全局安装由用户在界面上点一次来验收
- UI 改动必须在打包版上走一遍完整流程（用 `--remote-debugging-port` + CDP 脚本驱动，脚本用完就删）
- 测试升级/卸载时**不许卸载或覆盖用户机器上已装的智能体**（先问用户）；卸载用单测 + 隔离 prefix 的真实 npm 命令验证；确认弹窗只测取消/关闭路径
- 收录/淘汰了哪些智能体、为什么：`docs/superpowers/specs/2026-12-15-gap-analysis.md`；升级/卸载设计：`docs/superpowers/specs/2026-12-15-v0.3-upgrade-uninstall.md`
