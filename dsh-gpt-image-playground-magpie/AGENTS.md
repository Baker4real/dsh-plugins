# 生图工作台 · magpie 模型

DSH 本地 bundle 通过本机 magpie 网关为 `dsh-gpt-image-playground` 提供幻灵AI 模型。只接 `ai/gpt-image-2.6-sunburst` 与 `ai/gpt-image-2.6-flare`，排除 `codex/gpt-image-2`。不修改上游 vendored 工作台。

## 运行与验收

- 运行需在 DSH desktop profile 安装本 bundle，magpie 网关地址为 `http://127.0.0.1:3425/v1`。工作台版本和 Web 构建验收见上级 README「生图工作台的两个版本」。
- 用 Node 22+ 跑 `npm test` 离线回归，`npm run check` 检查语法并跑全部测试。禁止用真实生图做日常测试。
- 配置回读优先用 CDP（见 README），回退用 `node scripts/verify-workbench-profile.mjs --leveldb <LevelDB目录>`。只输出目标 profile 白名单字段。历史实机 CDP 未验证，LevelDB 通过不能证明该路径可用。
- 安装、升级或卸载先读 `D:\Codex\.codex\docs\agent-guidance\dsh-desktop-plugin-install.md`。本地源码升级不得重复 `install_bundle` 冒充更新。
- 办公室用 zip 快照，更新时须重传源码再安装。跨机更新或核对旧验收时查[部署记录和脚本位置](AGENTS.reference.md)，按证据目录中的 `step5a-staging.ps1`、`step5b-plugins.ps1` 定位步骤。

## 目录与边界

- Node.js ESM，无运行时 npm 依赖。`index.js` 通过 Cordis Host `webServer` 处理同源转发、请求头和图片 URL 转 base64。只转发 allowlist 路径，拒绝跨源浏览器调用。
- 网关不发布浏览器入口，不改工作台地址、存储或默认配置。真实 Key、cookie、完整工作台存储和临时图片签名 URL 不写入源码、测试、文档或输出。
- `test/` 用 `node:test` 验证同源、无客户端入口、卸载和脱敏回读。`locale/`、`icon.svg` 用于插件管理展示。README 纳入 OKF，本入口不纳入。
