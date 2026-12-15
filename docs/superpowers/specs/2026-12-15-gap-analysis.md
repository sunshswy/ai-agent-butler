# v0.2.0 缺口分析：还缺什么功能、还有哪些智能体没收录

> 日期：2026-12-15　起点：v0.1.0（`825abca`，5 个智能体）　结果：v0.2.0（14 个智能体）
> 方法：不凭印象。每个候选都查 npm 注册表拿到真实的包名、版本、Node 要求；能隔离安装的都实际装一遍、跑 `--version` / `--help`，拿到真实的命令名、退出码、登录子命令。

## 一、结论

1. **功能缺口**：v0.1 只是"能装"，离"小白能用"差 13 个功能点，v0.2 全部补齐；v0.3.0 又补上了升级/卸载（见 `2026-12-15-v0.3-upgrade-uninstall.md`）。另有 4 项评估后没做（Python 系智能体、自动装 Git、代理引导、自动更新），原因见第二节。
2. **智能体缺口**：调研了 80 多个包名，实测 18 个候选，**新收录 9 个**（iFlow、CodeBuddy、Kimi Code、Qoder 国内版、GitHub Copilot CLI、OpenCode、Cline、Kilo、Auggie），**淘汰 15 类**，理由见第三节。
3. **纠正了一个 v0.1 的隐患**：Claude Code 的官方安装脚本 `claude.ai/install.ps1` 在国内网络下会被跳转到一个"该地区不可用"的网页，v0.1 会把网页当脚本执行然后报一堆看不懂的错。v0.2 改走 npm，并给所有官方脚本加了"预检"。
4. **没验证的东西列在第五节**，不藏着。

## 二、功能缺口

| 功能 | v0.1 | v0.2 | 说明 |
|---|---|---|---|
| 搜索、筛选（推荐 / 新手入门 / 国内直连 / 有免费额度 / 已安装） | 无 | ✅ | 智能体多了以后必须有 |
| 卡片写明"要什么账号、国内能不能用、有没有免费额度" | 无 | ✅ | 小白最先问的三个问题。配方里 `account` / `region` / `free` 改为必填或显式声明 |
| 装完怎么用 | 只有"登录" | ✅ | 每个配方至少 2 条步骤说明（"打开使用 → 登录 → 打字提问"） |
| 登录状态（已登录 / 还没登录） | 无 | ✅ | 只对实测确认退出码的 Codex、Claude Code 开启 |
| 取消安装 | 无（关窗口才能停） | ✅ | 杀整棵进程树，不留孤儿 npm |
| 实时动态、下载进度、已用时间 | 无 | ✅ | 安装 5 分钟没有任何反馈，用户会以为死机 |
| "打开使用"（在专门的练习文件夹里启动） | 无 | ✅ | 避免智能体直接在桌面/主目录里干活 |
| 电脑体检（Node、软件源、磁盘、代理、5 个网站） | 无 | ✅ | 装不上时给一份能看懂、能复制的结果 |
| 官方脚本预检（取回来的是网页就不执行） | 无 | ✅ | 修 Claude Code 的地区封锁问题 |
| Node 版本规则精确化（`min` / `maxMajor` / `anyOf`） | 只比大版本 | ✅ | OpenClaw 要求 `>=24.16.0 <25 \|\| >=26.1.0`，老规则会误判 |
| Node 自动升级不写死版本线 | 写死 24 线 | ✅ | 运行时取 nodejs.org 最新 LTS |
| npm 11.16+ 拦截安装脚本的应对 | 无 | ✅ | 自动带 `--allow-scripts=<包名>`；老 npm 不带；不认就重试 |
| 前置检查（缺什么直接说） | 无 | ✅ | Kimi Code 在 Windows 上必须有 Git |
| 升级 / 卸载已装的智能体 | 无 | ✅ v0.3.0 | 自动查最新版并一键升级；确认后自动卸载并复验（npm 卸载 / Kimi 删目录清 PATH） |
| Python 系智能体（Aider、OpenHands 等） | 无 | ❌ 未做 | 需要新增 Python 安装器，工作量大 |
| 自动安装 Git for Windows | 无 | ❌ 未做 | 只做到"检查并告诉用户怎么装" |
| 代理引导 | 无 | ❌ 未做 | 体检里能识别代理，但不引导配置 |
| 自动更新 | 无 | ❌ 未做 | 内测阶段手动发新版 |
| 多语言界面 | 无 | ❌ 不做 | 目标用户是中文用户 |

### 没做的，为什么

- **Python 系智能体**：要新增一种"装 Python + pip/uv"的步骤类型，还要处理 Windows 上 Python 的 PATH 和 Microsoft Store 的假 python.exe 占位问题，是一个独立的大活。
- **自动装 Git**：Git for Windows 安装包需要管理员权限，且官方没有提供独立的校验文件。v0.2 先做到"检查 + 告诉用户去哪下、怎么点"。

## 三、智能体收录清单

### 收录（14 个，全部实测过安装和启动）

| 智能体 | 厂商 | 安装方式 | 实测版本 | Node 要求 | 启动命令 | 登录方式 | 国内可用 |
|---|---|---|---|---|---|---|---|
| Gemini CLI ⭐ | Google | npm `@google/gemini-cli` | 0.73.0 | ≥ 20 | `gemini` | 首次启动浏览器登录 | 需国际网络 |
| Qwen Code ⭐ | 阿里通义 | npm `@qwen-code/qwen-code` | 0.30.0 | ≥ 22 | `qwen` | `/auth` | 直连 |
| iFlow CLI | 心流 | npm `@iflow-ai/iflow-cli` | 0.5.19 | ≥ 20 | `iflow` | 首次启动登录 | 直连 |
| CodeBuddy Code | 腾讯 | npm `@tencent-ai/codebuddy-code` | 2.191.1 | 无 | `codebuddy` | 首次启动登录 | 直连 |
| Kimi Code | 月之暗面 | 官方脚本 `code.kimi.com/kimi-code/install.ps1` | 2.10.0 | 不需要 Node | `kimi` | `kimi login` | 直连 |
| Qoder CLI 国内版 | 阿里 Qoder | npm `@qodercn-ai/qoderclicn` | 1.1.111 | ≥ 20.18.1 | `qodercn` | `qodercn login` | 直连 |
| Codex CLI | OpenAI | npm `@openai/codex` | 0.177.4 | 无 | `codex` | `codex login`（可检测状态） | 需国际网络 |
| GitHub Copilot CLI | GitHub | npm `@github/copilot` | 1.0.125 | 无 | `copilot` | `copilot login` | 需国际网络 |
| Claude Code | Anthropic | npm `@anthropic-ai/claude-code` | 2.1.346 | ≥ 18 | `claude` | 首次启动登录（可检测状态） | 需国际网络 |
| OpenCode | 开源社区 | npm `opencode-ai` | 1.19.6 | 无 | `opencode` | `opencode auth login` | 看接的模型 |
| Cline CLI | Cline | npm `cline` | 3.0.76 | 无 | `cline` | `cline auth` | 看接的模型 |
| Kilo Code CLI | Kilo Code | npm `@kilocode/cli` | 7.8.40 | 无 | `kilo` | `kilo auth` | 看接的模型 |
| Auggie | Augment Code | npm `@augmentcode/auggie` | 1.2.3 | ≥ 20.6.0 | `auggie` | `auggie auth login` | 需国际网络 |
| OpenClaw | 开源社区 | npm `openclaw` | 2026.12.11 | ≥ 24.16 且 < 25，或 ≥ 26.1 | `openclaw` | `openclaw onboard` | 看接的模型 |

⭐ = 推荐位（只放入门级、有代表性的两个）。

**实测中发现并已处理的细节**

- iFlow 的 `iflow --version` 会打印版本号但退出码是 `3221226505`（不是 0）。只看退出码会误判成"没装好"，所以配方配了 `outputPattern`，安装验证和"已安装"检测都认版本号。
- Kimi Code 官方脚本默认装到 `~/.kimi-code`，并把 `~/.kimi-code/bin` 写进用户 PATH。新开的终端才生效，所以管家自己把这个目录加进 PATH 再启动。
- GitHub Copilot CLI 官方要求 Windows 上有 PowerShell 7 以上；绝大多数国内电脑只有自带的 5.1。`--version` / `--help` 在 5.1 下能跑，但没验证登录后的完整功能，已在卡片上写明。
- Qwen Code 的 `/auth` 现在要求 Plus / Pro 订阅或 API Key，卡片上如实写了，没有标"免费"。

### 淘汰的，以及为什么

| 候选 | 结论 | 原因 |
|---|---|---|
| Amp（`@ampcode/cli`） | 实测失败 | 能装上，但 `amp --version` 直接报错退出，Windows 上跑不起来 |
| Droid（`droid`） | 实测失败 | 装完启动报"找不到 win32-x64 的二进制" |
| Crush（`@charmland/crush`） | 实测失败 | npm 安装阶段直接崩溃（装了 472 秒后报错） |
| Kiro CLI（`kiro-cli` / `@aws/kiro-cli`） | 无法确认 | 官方安装包 350MB，本机磁盘只剩 2GB，下载超时；安装类型和目录没摸清，不敢录 |
| Cursor CLI（`cursor-agent`） | 无法确认 | 官方文档地址已迁移，当前网络下无法核对安装方式 |
| Goose（`@block/goose-cli`） | 暂不收录 | npm 上的包是 0.1.x 实验版，不是官方推荐渠道 |
| Jules（`@google/jules`） | 暂不收录 | 包是真的，但它是云端异步任务，不是本地命令行工具，和管家的使用方式不匹配 |
| MiMo Code（`@mimo-ai/cli`） | 暂不收录 | 0.1.x 早期版本 |
| Continue CLI、Pi Coding Agent | 不收录 | 面向熟练用户，需要较多配置 |
| Hermes Agent、claude-code-router | 不收录 | 属于路由/编排类工具，不是给小白的 |
| `hermes-agent`、`zcode-app-cli`、`grok-cli`、`snow-ai`、`cursor-agent`、`kiro-cli` 等同名包 | 不收录 | 查了注册表，这些是个人上传的同名包，不是官方的 |
| Aider、OpenHands、Trae Agent、Kimi CLI（`@moonshot-ai/kimi-cli`）、Comate CLI、Lingma CLI | 未收录 | 基于 Python，管家目前只会装 Node.js 系的工具 |
| ZCode、Antigravity 等 | 不收录 | 是桌面应用，不是命令行工具 |
| Dify、n8n、Coze | 不收录 | 需要 Docker 或是云平台 |
| 各类聊天客户端 | 不收录 | 你一开始就明确只要"命令行 AI 智能体" |

## 四、免费额度的标注原则

只给有把握的标：Gemini CLI（有免费额度）、GitHub Copilot CLI（有免费档，额度有限）。其他工具要么政策经常变、要么没查到可靠来源，**宁可不标，也不乱标**。

## 五、没验证的（诚实清单）

1. **macOS**：所有 mac 分支（pkg 安装、`.command` 文件、bash 脚本、PATH）只过了单元测试的逻辑，没在真机上跑过。dmg 需要推到 GitHub 走 Actions 打包，这一步要你决定是否推送。
2. **没装 Node 的电脑**：自动安装 Node + 弹授权窗口这条路径没在"干净的电脑"上试过（本机已有 Node 24.19）。
3. **新收录的 9 个**：做的是"隔离安装 + 真实运行"，没有在管家里做真正的全局安装（安装全局依赖是红线，需要你点头）。你在界面上点一次安装，就是最好的验收。
4. **登录流程**：只确认了登录子命令存在，没有真实账号走完整个登录。
5. **npm 11.16+ 的脚本拦截**：管家放行的是智能体自己这个包的安装脚本；个别依赖（如 iFlow、Auggie 用到的 node-pty）的安装脚本仍会被拦。基础命令实测可用，高级终端功能可能受影响。
6. **走代理的网络**：管家自己的联网会跟随系统代理，但 npm 走的是它自己的代理配置，两者不一致时的情况没测过。
7. **"有免费额度"标签**：除上面两个外都没标，原因见第四节。

## 六、需要你决定的事

1. 新收录的 9 个，要不要你在界面上各点一次安装做验收？（我不动你的全局环境。）
2. 要不要推到 GitHub 触发 mac 打包？（`git push` 是红线，我不自己推。）
3. v0.3 优先做哪个：升级/卸载、Python 系智能体、还是自动装 Git？
