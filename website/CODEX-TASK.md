# 任务：把「AI智能体管家」下载站部署到 ai.whzr.cn

> 交给 Codex 执行的部署任务书（2026-12-23）。站长已确认上线。
> 铁律：**只新增/修改与"AI智能体管家"相关的文件；不改、不删现有 WordPress 文章、主题和其它网站内容；唯一允许的改动是 WP 首页顶部加一条下载横幅；拿不准的地方停下来在输出里说明，不要猜。**

## 背景
- ai.whzr.cn 是 WordPress 内容站（玩货 AI 实干库），你负责维护，服务器信息你已有。
- 「AI智能体管家」是一个给小白的 AI 工具安装器（Electron 打包的 exe），现在要把它的下载页和 4 个配置文件部署上去。
- 软件里预埋的通道地址（已定死，不能改路径）：`https://ai.whzr.cn/catalog.json`、`https://ai.whzr.cn/notice.json`、`https://ai.whzr.cn/latest.json`、`https://ai.whzr.cn/qr-gzh.png`（公众号二维码图片，站长稍后自己提供）。

## 本地文件位置（源）
- 下载页：`C:\Users\sun4h\Desktop\AI智能体管家\website\index.html`
- 配置模板：`C:\Users\sun4h\Desktop\AI智能体管家\website\config-examples\`（catalog.json / notice.json / latest.json）
- 安装包：`C:\Users\sun4h\Desktop\AI智能体管家\release\AI智能体管家 0.6.0.exe`（绿色版，74MB）和 `release\AI智能体管家 Setup 0.6.0.exe`（安装版）

## 部署步骤
1. **下载页**：把 index.html 放到 `https://ai.whzr.cn/download/`（可访问即可：nginx location、WP 子目录或静态目录都行）。**不覆盖 WP 首页**。
2. **安装包**：两个 exe 上传到下载页同目录或 OSS（你有 OSS 就优先 OSS+CDN，ECS 直挂也行但注意带宽），并改名为（必须与 index.html 里两个按钮的 href 完全一致）：
   - `AI智能体管家-0.6.0-绿色版.exe`
   - `AI智能体管家-0.6.0-安装包.exe`
   如果实际放在不同目录/域名，就同步修改 index.html 两个 href 后再上传。
3. **配置文件**：三个 JSON 放站点根目录（URL 必须正好是根目录下这三个名字）：
   - `catalog.json`：用模板原样（recipes 为空数组没问题，软件会回退内置清单）
   - `notice.json`：把模板的 `enabled` 改为 `false` 先不展示（站长以后自己编辑内容再开）
   - `latest.json`：version 填 `"0.6.0"`（和当前软件一致 → 老用户不会收到多余的新版提示）
4. **nginx**：`*.json` 加 `Cache-Control: no-cache`（改配置要立即生效）；确认全站 https 正常。
5. **WP 首页横幅**：首页最顶部加一条显眼横幅：文案「⬇️ 下载 AI智能体管家（免费）· 一键安装 14 个 AI 编程智能体」，链接到 `https://ai.whzr.cn/download/`。用 WP 后台自定义 HTML 小工具或主题 header 钩子实现，**不要动其它内容**。
6. **公众号二维码**：跳过（站长稍后自己上传 `qr-gzh.png` 到站点根目录，上传前软件里显示占位提示，属正常）。

## 验证（做完逐条执行并在输出里贴结果）
- `curl -I https://ai.whzr.cn/download/` → 200
- `curl -I https://ai.whzr.cn/AI智能体管家-0.6.0-绿色版.exe` → 200（URL 里的中文文件名要用 URL 编码测试或确认 curl 能处理）
- `curl -s https://ai.whzr.cn/latest.json` → 返回 `{"version":"0.6.0",...}`
- `curl -s https://ai.whzr.cn/notice.json` → 200 且 enabled=false
- WP 首页源码里能搜到"下载 AI智能体管家"横幅链接
- 现有 WP 首页/文章抽查一篇，确认没被改动

## 完成后汇报
列出全部最终 URL 清单 + 每条验证结果 + 实际把 exe 放在了哪里（ECS 路径还是 OSS），以及有没有遇到任何异常。
