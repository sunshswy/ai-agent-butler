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
src/recipes/        安装配方（每智能体一个 .json）
scripts/            打包与 CI 脚本
docs/superpowers/   设计文档与实现计划
```

## 配方开发规范
- 新增智能体**只加 recipes/*.json，不改引擎代码**；引擎不支持的新步骤类型才动引擎
- 配方必须含：`id/name/tagline/difficulty/deps/install(按平台)/verify/postInstall`
- 所有安装命令实现前必须在官方文档核对，写进配方注释来源 URL
- `verify` 命令必须真实可跑（如 `claude --version`），装完必须验证

## 代码规范
- 注释、README、UI 文案全部中文；变量/函数/命令英文
- 用户可见文案禁止技术黑话，报错必须翻译成人话（见 engine/errors.js 映射表）
- 日志落盘 userData/logs，敏感信息（Key、token）禁止写日志

## 红线（继承全局规则）
- 删除文件/目录、git push、安装全局依赖、公开发布 → 必须先问用户
- 不收集任何用户数据，不内置任何 API Key

## 测试与验收
- engine/ 改动必须过 `npm test`
- 新配方必须在本机（Windows）端到端实测：从"未装"到"装完 verify 通过"
- UI 改动必须手动走一遍完整安装流程
