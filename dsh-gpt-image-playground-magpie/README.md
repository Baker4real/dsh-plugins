---
title: 生图工作台 · magpie 模型
type: readme
status: verified-local
owner: dsh-gpt-image-playground-magpie
intent: 让 DeepSeek Harness 的生图工作台（dsh-gpt-image-playground）经同源路由使用 magpie 网关里幻灵AI 的两个 GPT Image 模型
tags:
  - deepseek-harness
  - dsh-plugin
  - magpie
  - gpt-image
  - huanling
---

# 生图工作台 · magpie 模型（DSH bundle）

给已安装的 [dsh-gpt-image-playground](https://www.npmjs.com/package/dsh-gpt-image-playground)（左栏「生图工作台」）接入 magpie 网关里幻灵AI（provider `ai`）的两个生图模型：

- `ai/gpt-image-2.6-sunburst`
- `ai/gpt-image-2.6-flare`

模型名来自 `magpie tools` 里 `generate_image` 的 `--model` 可选值（2026-11-09，magpie 0.1.3358）。

## 组成

| 部分 | 文件 | 作用 |
|---|---|---|
| Host 路由 | `index.js` | `/plugins/dsh-gpt-image-playground-magpie/v1/{models,images/generations,images/edits}` 转发到 magpie 网关 `http://127.0.0.1:3425/v1`；其他路径 404。浏览器的 `Authorization`（工作台必填的占位 key）、cookie 和 `User-Agent` 不转发；Host 进程有 `MAGPIE_GATEWAY_KEY` 时改发这个 key。成功的 JSON 生图响应里的 `url` 在主机侧下载（带浏览器 UA）并改成 `b64_json`；下载失败时保留 `url`。 |

从 0.2.2 起仅提供 Host 网关，不注册浏览器端模块。扩展不会读取或修改工作台存储、重写 iframe 地址或切换配置。已有配置可继续使用。

### 请求和响应限额（0.2.4）

- **上传：每次 96 MiB。** 有明确长度且未超限时，Host 分块转发原始字节，确认正常结束后才发送最后一块。长度未知时，先在限额内完整校验，再把原分块送到网关。声明或实际大小超限返回 `413`。
- **网关 JSON：每次 96 MiB。** 只限制生图、编辑成功的原始 JSON，不含 Host 后续内联的图片。声明长度或解压后字节数超限时停止读取，返回说明 JSON 超限的 `502`。SSE 和上游错误响应仍直接转发。
- **图片下载：每次响应共享 64 MiB。** 按原顺序分批处理 URL，每批最多两张，首张响应头通过检查后可并发读取正文。Host 按解压后的字节累计，边读边转 Base64；中途失败已读的部分也计入额度。上游已有的 `b64_json` 不占下载额度。

声明长度超过剩余额度或下载失败时保留该图的 `url`，后续较小的图仍可内联。并发时按实际读取顺序扣减；额度耗尽会停止无法完成的下载并保留未处理的链接，结果顺序不变。关闭面板或请求超时（15 分钟）会取消进行中的上传和下载。

为什么要单独的路由：magpie 网关不回 CORS 预检（`OPTIONS` 返回 404），工作台在页面里直连会被浏览器拦截；工作台插件自带的 `/proxy` 只有一个全局目标，而且会把 DSH 主机 cookie 一起转发出去，所以没有占用它。路由只接受 DSH 同源页面、`dsh-app://app` 桌面桥或无 `Origin` 的本机非浏览器请求，拒绝其他网站经 loopback 触发生图。

两处改写的原因（2026-11-09 实测）：

- magpie 会把客户端 `User-Agent` 透传给幻灵；幻灵的 Cloudflare 对非浏览器 UA（如 `Python-urllib`）回 `403 error code: 1010`。不带浏览器 UA 时 magpie 用自己的，能过。
- 幻灵把结果图放在 `https://api.huanling.icu/sub2api-temp-images/...` 临时链接里，不带 `Access-Control-Allow-Origin`，非浏览器 UA 同样 1010；工作台在页面里下载必然失败，所以由主机侧转成 base64。

桌面版里工作台的源是 `dsh-app://app`，手动配置的 API URL 是 `dsh-app://app/plugins/dsh-gpt-image-playground-magpie/v1`，由桌面壳转发给 DSH 主机，不依赖主机端口。网页版用当时页面的 origin。

## 上游集成契约

需要修改导入、配置存储或模型切换时，先查上游文档和源码，不要从 `vendor-app/assets/` 的压缩产物反推：

- [URL 传参快速填充](https://github.com/CookSleep/gpt_image_playground#url-quick-fill)：旧版使用工作台的 URL 导入功能，现已撤下自动导入。应用会把模型列表规整成逗号加空格，所以验证时按数组解析，不做整串字面比较。
- [预置配置 JSON](https://github.com/CookSleep/gpt_image_playground#preset-config-json)：`baseUrl` 末尾 `/` 的拼接规则、模型列表和 `apiMode` 的正式定义。
- [上游 `src/`](https://github.com/CookSleep/gpt_image_playground/tree/main/src)：实现细节的优先来源；插件内 vendored 构建只用于核对当前实际运行版本。
- 工作台在自己的 `localStorage["gpt-image-playground"]` 持久化 `{ state: { settings: { profiles, activeProfileId } } }`；旧版导入的 ID 是 `magpie-huanling`。这与 Host 侧 `~/.dsh/gpt-image-playground/profiles.json` 是两套存储，不要混用。下方验证脚本针对旧版导入的 ID，不用于判断其他手动配置是否可用。

## 配置

`gatewayUrl`（可选，默认 `http://127.0.0.1:3425/v1`），写在 profile 的 `cordis.patch.yml`：

```yaml
- id: gpt-image-playground-magpie
  config:
    gatewayUrl: http://127.0.0.1:3425/v1
```

## 测试

需要 Node 22+，全部使用本地假网关、假图床和模拟浏览器；不访问外部网络、不消耗真实生图额度。

```powershell
npm test
npm run check
```

覆盖：同源、路由和请求头过滤，已知长度流式上传与分块上传超限，停发超时和客户端中断，JSON 声明及解压超限，SSE 首帧和 Cloudflare 1010 错误透传，并发图片的共享限额、断流保留链接和取消，以及无浏览器端自动导入、CDP 白名单、Snappy 和压缩 SSTable 离线解析。

## UI 验证

`scripts/verify-workbench-profile.mjs` 只输出目标 profile 及生图参数（`params.size`、`quality`、`complexity`、`output_format`、`n`、`background`）的白名单字段和布尔检查，不输出任何 API Key、提示词草稿或其他供应商配置。可附加 `--expect-size <WxH|auto>` 额外断言目标出图尺寸（例如 4K 1:1 对应的 `2880x2880`）。退出码：`0` 全部通过，`1` 配置不完整或尺寸不符，`2` 数据源不可用。

获得浏览器操作授权后，优先按 `web-access` skill 的前置检查复用 CDP Proxy，再只读当前已打开的工作台 iframe；脚本不创建 tab、不点击、不写页面状态：

```powershell
# 桌面版目标；网页版可改 --target 127.0.0.1:1903
node scripts/verify-workbench-profile.mjs --cdp http://localhost:3456 --target dsh-app://app
```

CDP 不可用或只需离线证据时，才读 Chromium LevelDB。解析器支持 `.log` 和 Snappy 压缩的 `.ldb` SSTable（含 restart array），接受模型列表的空白差异，选择最新可解析记录，并且同样只输出白名单：

```powershell
node scripts/verify-workbench-profile.mjs --leveldb 'C:/Users/WINDOWS/AppData/Roaming/@deepseek-ai/dsh-desktop/Local Storage/leveldb'
```

## 安装与撤销

- 安装：DSH 插件管理安装本目录绝对路径（`plugin_manager install_bundle`）。本地源码升级按 `D:\Codex\.codex\docs\agent-guidance\dsh-desktop-plugin-install.md` 的「本地目录 bundle 升级」执行，不重复调用安装来冒充更新。
- 撤销：移除 bundle；工作台里已导入的「幻灵AI · magpie」配置需要在 设置 → API 配置 里手动删除。
- 新增配置：在工作台的「设置 → API 配置」里手动添加上述同源地址，选择 Images 模式和所需模型。无需清除任何已有配置或浏览器存储。
