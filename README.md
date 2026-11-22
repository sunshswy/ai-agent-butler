# AI智能体管家

给 AI 小白的傻瓜式智能体安装器。**点一下按钮，把 AI 编程智能体装到能用**，全程不用敲命令。

## 它能帮你装什么

| 智能体 | 说明 | 难度 |
|---|---|---|
| Gemini CLI | Google 出品，有免费额度 | 入门 |
| Qwen Code | 阿里通义出品，国内直连 | 入门 |
| Claude Code | Anthropic 官方 | 进阶 |
| Codex CLI | OpenAI 官方，需 ChatGPT 账号 | 进阶 |
| OpenClaw | 个人 AI 助理，可接微信/TG | 进阶 |

缺 Node.js？工具会自动帮你装（会弹一次 Windows 授权窗口，点"是"就行）。

## 内测用户看这里（重要）

这个版本没有做代码签名，所以第一次打开会有系统提示，**不是病毒**，是内测版的正常现象：

- **Windows**：双击打开时如果出现蓝色的「Windows 已保护你的电脑」，点 **更多信息** → **仍要运行**
- **Mac**：第一次打开如果提示"无法验证开发者"，**右键点图标 → 打开 → 打开**

## 怎么用

1. 打开工具，看到 5 张卡片
2. 点你想装的智能体的 **立即安装**（推荐小白从「Gemini CLI」或「Qwen Code」开始）
3. 等进度条走完（中途弹窗就点"是"）
4. 装完点 **去登录**，会弹出黑色终端窗口，跟着里面的提示做
5. 登录完，在终端里输入它的名字（比如 `gemini`）就能用了

## 遇到问题

- 点卡片里的 **查看日志**，把弹出的日志文件发给能帮你的人
- 安装失败点 **重试**，大部分问题重试就能解决
- 网络问题最常见：确认网络正常再试

## 给开发者

```bash
npm install          # 装依赖
npm test             # 41 个单元测试
npm start            # 跑起来看看
npm run dist:win     # 打 Windows 绿色版 + 安装包（release/ 目录）
npm run dist:mac     # mac dmg 需要在 mac 上跑，或推 tag 走 GitHub Actions
```

- 加新智能体：在 `src/recipes/` 加一个 JSON 配方即可，不改代码
- 设计文档：`docs/superpowers/specs/`，实现计划：`docs/superpowers/plans/`
- 项目规则见 `CLAUDE.md`
