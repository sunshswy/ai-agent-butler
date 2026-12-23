# 上线手册：AI智能体管家 下载站 + 内容通道配置

> 面向：已有阿里云 ECS（上面跑着几个网站）+ 准备一个域名。照本文一步步做即可上线。
> 红线提醒：正式对公网上线前需要你确认；本文只是手册。

## 〇、架构总览（三层通道对应三个文件）

| 通道 | 软件里的作用 | 服务器上的文件 | 环境变量（软件读取） |
|---|---|---|---|
| 智能体目录 | 启动时拉取，不发版上新智能体 | `catalog.json` | `BUTLER_CATALOG_URL` |
| 公告/推广位 | 启动时展示一条横幅（推广自动带角标，可关闭） | `notice.json` | `BUTLER_NOTICE_URL` |
| 自更新检查 | 有新版时提示"去下载" | `latest.json` | `BUTLER_UPDATE_URL` |
| 匿名统计 | 用户开启后才发一次 ping（版本+系统） | 可先用 nginx 日志统计 | `BUTLER_STATS_URL` |
| 官网入口 | 软件底部"官网/下载最新版"链接 | 就是下载站本身 | `BUTLER_WEBSITE_URL` |

三个 JSON 的模板在 `website/config-examples/`。**改这些 JSON = 所有已装用户下次打开立即生效，不用发新版。**

## 〇·一、公众号联动（用户私域）

1. **软件"关于"弹窗**：底部"关于 · 华子上网"→ 弹窗里显示公众号二维码。二维码图片路径固定为 `https://ai.whzr.cn/qr-gzh.png`——把公众号二维码图片命名为 `qr-gzh.png` 上传到站点根目录即显示（软件里和下载页自动出现）。
2. **公众号自动回复**：在公众号后台设置关键词自动回复——用户发送「**下载**」→ 自动回复 `https://ai.whzr.cn/download/`（最好附一句"电脑上打开此链接，点绿色按钮下载"）。
3. 闭环：软件 → 扫码关注公众号 → 公众号推送新版本/教程/推广 → 用户回下载页。公众号是可反复触达的通道，比广告位更稳。
4. 软件与下载页都已带署名（华子上网 · 仅供学习参考）与免责声明；推广位展示时自动带"推广"角标。

## 一、安装包放哪（结论：OSS+CDN 主通道，网盘只做备用）

- **推荐：阿里云 OSS + CDN**。约 0.2~0.8 元/GB：1000 人下载 74MB ≈ 74GB ≈ 20~60 元。下载快、直链稳定、不占 ECS 带宽。
  - 步骤：OSS 建 Bucket（读写权限=公共读）→ 上传两个 exe（文件名必须和 `website/index.html` 里的链接一致：`AI智能体管家-0.6.0-绿色版.exe`、`AI智能体管家-0.6.0-安装包.exe`）→ 绑定 CDN 加速域名（也需要备案过的域名）→ 把下载链接填进 `index.html` 的两个按钮 href。
- **ECS 直挂（备选）**：只建议带宽 ≥5Mbps 或按量计费。1Mbps 带宽下 74MB 一个人要下 10 分钟，会把整台服务器拖慢，影响你其他网站。
- **百度网盘：只做备用**。页面上加一行"备用下载（网盘）"链接。不要做主通道：要装客户端、要登录、限速，小白转化率差。

## 二、域名与上线（现实方案：直接用 ai.whzr.cn）

**定论（2026-12-23 与用户确认）**：ai.whzr.cn 是已备案子域名（"玩货 AI 实干库"，原创 AI 办公教程站，WordPress），**当天就能上线，不需要任何备案流程**。内容与管家受众完全重合（教用 AI 的人 → 装 AI 工具），内容保留，形成"教程 → 工具"闭环：

1. **下载页**：本目录 `index.html` 放到 `https://ai.whzr.cn/download/`（nginx `location /download/` 指向静态目录；或做成 WP 页面）。**不覆盖 WP 首页**——保留已有收录和视频引流落地页。
2. **首页横幅**：WP 首页顶部加一条"⬇️ 下载 AI智能体管家（免费）"横幅跳 `/download/`（WP 后台加自定义 HTML 小工具即可）。
3. **配置 JSON**：三个文件放站点根目录 `https://ai.whzr.cn/catalog.json`、`notice.json`、`latest.json`（nginx 对 .json 关缓存）。
4. **软件侧 URL 填写**（打包环境变量或改常量）：
   `BUTLER_CATALOG_URL=https://ai.whzr.cn/catalog.json`
   `BUTLER_NOTICE_URL=https://ai.whzr.cn/notice.json`
   `BUTLER_UPDATE_URL=https://ai.whzr.cn/latest.json`
   `BUTLER_STATS_URL=https://ai.whzr.cn/ping`
   `BUTLER_WEBSITE_URL=https://ai.whzr.cn/download/`
5. **以后想要独立品牌域名**：注册新域名走备案（2~4 周），下来后新域名 301 到 ai.whzr.cn/download/，两头不耽误。

### 通用参考：全新子域名/新域名上线（备用方案）

1. **先快速上线**：用已备案主域名的子域名——新增子域名不需要重新备案，DNS 加记录当天可用。
2. **新域名**：走 ICP 备案（阿里云控制台提交，约 2~4 周）后切换。
3. **HTTPS**：certbot 或阿里云免费证书（软件里所有远程地址都要求 https）。

## 三、ECS nginx 配置（子域名示例）

```nginx
server {
    listen 443 ssl;
    server_name ai.你的域名.com;
    root /var/www/butler-site;          # 放 website/index.html 和三个 json 的目录
    index index.html;

    # 三个配置文件不允许缓存（改了要立即生效）；exe 大文件允许缓存
    location ~* \.(json)$ {
        add_header Cache-Control "no-cache";
    }
    location ~* \.(exe)$ {
        add_header Cache-Control "public, max-age=86400";
    }
}
server {
    listen 80;
    server_name ai.你的域名.com;
    return 301 https://$host$request_uri;
}
```

文件摆放：
```
/var/www/butler-site/
├── index.html                      # website/index.html
├── AI智能体管家-0.6.0-绿色版.exe    # release/ 里的绿色版改名
├── AI智能体管家-0.6.0-安装包.exe    # release/ 里的安装包改名（或走 OSS 链接）
├── catalog.json                    # 目录文件（模板：config-examples/catalog.json）
├── notice.json                     # 公告/推广位（模板：config-examples/notice.json）
└── latest.json                     # 自更新检查（模板：config-examples/latest.json）
```

## 四、把 URL 填回软件（两种方式任选）

**方式 A（推荐）：打包时用环境变量注入，不用改代码**
```bash
BUTLER_CATALOG_URL=https://ai.你的域名.com/catalog.json \
BUTLER_NOTICE_URL=https://ai.你的域名.com/notice.json \
BUTLER_UPDATE_URL=https://ai.你的域名.com/latest.json \
BUTLER_STATS_URL=https://ai.你的域名.com/ping \
BUTLER_WEBSITE_URL=https://ai.你的域名.com \
npm run dist:win
```
**方式 B：改 src/main/index.js 顶部的 5 个常量为正式地址**，重新打包。

> 注意：EXE 文件名里的版本号变了（比如发 0.5.1），要同步改 `index.html` 的按钮 href 和 `latest.json` 的 version/url 两处。

## 五、统计怎么用（第一期零开发）

`BUTLER_STATS_URL` 指向站内任意一个地址（比如 `/ping`），软件开启统计的用户启动时会 GET 一次 `?v=版本&p=系统`。第一期不用写任何后端：**直接看 nginx access 日志数 `/ping` 的次数**就是启动量。
注意：软件里统计开关**默认关闭**，用户主动开启才会发——这是合规红线，别改成默认开。

## 六、上线 checklist

- [ ] 域名解析 + HTTPS 证书配好
- [ ] 两个 exe 上传（OSS 或 ECS），页面按钮链接点一遍确认能下载
- [ ] 三个 JSON 上传，用浏览器访问 URL 确认返回内容
- [ ] 用环境变量重新打包一版"正式包"，装到一台测试机上确认：公告横幅出现、关掉后不再出现、新版提示只在新版更高时出现
- [ ] 免责声明在页面上可见（推广标注原则已写进 index.html）
- [ ] （公开发布前需你最终确认——这是约定好的红线）
