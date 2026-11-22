# AI智能体管家 — 设计规格（MVP）

日期：2026-11-23 ｜ 状态：已获用户批准（Codex 由用户追加）

## 1. 背景与目标

AI 小白安装命令行智能体（Claude Code、Gemini CLI 等）要装 Node.js、敲 npm 命令、配 Key，每一步都会卡住。本工具把它们全部自动化：**点一个按钮，装到能用**。

- 目标用户：不懂命令行的 AI 初学者
- 平台：Windows 10/11 x64 + macOS（Apple Silicon / Intel）
- 分发：最小内测——绿色版直接发身边几个人试用，不做代码签名
- 成功标准：一台裸 Windows 机器，用户只点按钮，把 Gemini CLI 装到可运行；5 个配方全部本机端到端实测通过

## 2. 非目标（二期再说）

自动更新、聊天客户端类智能体、Docker 平台类（Dify/n8n）、卸载管理、多语言、代码签名/公证。

## 3. 架构

Electron 双进程，核心是**安装配方（Recipe）系统**：

- 主进程 = 安装引擎：环境检测、按配方执行步骤、下载、日志、IPC 推进度
- 渲染进程 = 商店界面，无业务逻辑，只发指令收事件
- 通信：`preload.js` 用 contextBridge 暴露 `installAgent(id)` / `onProgress(cb)` / `listAgents()` 白名单 API

**加新智能体 = 加一个 recipes/*.json，不改引擎。** 这是工具可持续的关键。

## 4. 配方 Schema

```json
{
  "id": "gemini-cli",
  "name": "Gemini CLI",
  "tagline": "Google 出品，有免费额度，适合入门",
  "difficulty": "入门",
  "homepage": "https://…",
  "sourceDocs": "https://…（命令核对来源）",
  "deps": [{ "type": "node", "minVersion": "20" }],
  "install": {
    "win":  [{ "kind": "npm-global", "package": "@google/gemini-cli" }],
    "mac":  [{ "kind": "npm-global", "package": "@google/gemini-cli" }]
  },
  "verify": { "command": "gemini --version", "expectExit": 0 },
  "postInstall": { "kind": "terminal-login", "command": "gemini", "guide": "…人话教程" }
}
```

执行器只支持 4 种步骤类型（MVP 封顶）：
- `npm-global`：npm 全局安装（自动走国内镜像 npmmirror，失败回退官方源）
- `download-install`：下载安装包（校验 SHA256）→ Windows msi 静默安装（会弹 UAC）/ macOS 引导双击 pkg
- `script-run`：官方安装脚本（Windows `irm … | iex` / macOS `curl … | bash`）
- `command`：单条验证/收尾命令

## 5. 首批配方（命令已核对官方来源，实现时再次确认版本）

| id | 安装方式 | 前置 | 难度 | 来源 |
|---|---|---|---|---|
| claude-code | 原生安装器（自带运行时，无需 Node） | 无 | 进阶 | claude.ai/install |
| gemini-cli | `npm i -g @google/gemini-cli` | Node ≥20 | 入门 | npmjs.com |
| qwen-code | `npm i -g @qwen-code/qwen-code` | Node ≥18 | 入门 | npmjs.com |
| codex-cli | `npm i -g @openai/codex` | Node ≥18 | 进阶（需 ChatGPT 账号） | npmjs.com/package/@openai/codex |
| openclaw | 官方安装脚本 | Node ≥22（npm ≥11.19） | 进阶 | docs.openclaw.ai/install |

## 6. 依赖环境处理

- **Node.js 缺失**：Windows 下载官方 LTS msi → 静默安装（弹一次 UAC，是正常现象，界面上提前告诉用户"待会会弹窗，点'是'"）；macOS 下载 pkg → 引导双击图形安装（小白对熟悉的安装窗口不害怕）
- **npm 网络**：默认 `--registry=https://registry.npmmirror.com`，失败自动重试官方源
- **检测**：启动时逐个跑 verify 命令判断已装/未装（`where`/`which` + `--version`）

## 7. 界面（3 屏状态机）

每个智能体独立状态：`未装 → 安装中 → 待配置 → 已就绪`（安装失败可重试）

1. **商店页**：卡片网格——图标、一句话人话简介、难度标签、状态徽章、大按钮
2. **安装页**：步骤清单实时打勾（检测环境 → 装依赖 → 装智能体 → 验证）；失败显示人话错误 + 重试按钮 + 查看日志
3. **完成页**：需要登录的一键打开终端执行登录命令（如 `claude`），附"复制命令""看图文教程"；再送一页"首次打开本工具遇到安全提示怎么办"图文指南（SmartScreen / Gatekeeper）

## 8. 错误处理

- 人话翻译映射表（engine/errors.js）：网络超时→"网络不稳，点重试"；权限不足→引导点管理员弹窗；命令不存在→"依赖没装上，点重试重新检测"
- 日志落盘 `userData/logs/`，安装页可一键打开
- 每步可重试；安装命令天然幂等
- 下载包校验 SHA256

## 9. 安全与隐私

不收集任何用户数据；不内置任何 API Key；配方只执行白名单步骤类型；下载文件校验哈希。

## 10. 项目结构

```
AI智能体管家/
├── CLAUDE.md                # 项目规则（约束先行）
├── package.json
├── src/main/index.js        # 主进程入口
├── src/main/engine/         # executor / detector / errors / registry
├── src/main/preload.js
├── src/renderer/            # index.html / app.js / style.css
├── src/recipes/*.json       # 5 个配方
├── scripts/                 # 打包 / GitHub Actions mac 打包
└── docs/superpowers/        # 设计文档、实现计划
```

## 11. 打包分发

- electron-builder：Windows `portable`（绿色版）+ `nsis`；macOS `dmg` 由 GitHub Actions 自动构建
- 未签名 → 工具内附首次打开图文指南；用户数据存 `userData/`

## 12. 测试与验收

- 单元测试：executor（mock 命令）、recipe 校验、错误翻译映射
- 端到端：Windows 本机逐个实测 5 个配方（真实安装→verify 通过→打开终端能跑）
- 手动回归：UI 完整流程（未装→装→配置→就绪）、断网场景、重试场景
