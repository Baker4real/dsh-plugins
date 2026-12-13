# DSH Compaction 256K

DSH Desktop 的 Cordis 压缩扩展（Node.js ESM、YAML composition、DSH compaction API）。阈值默认 256K，可配置。

## 怎么跑

- 通过 `plugin_manager` 从 `D:/agents/projects/dsh-plugins/dsh-compaction-256k` 安装；不要直接编辑 profile 配置。
- 用 DSH bundled Node 24+ 跑完整门禁 `pnpm run check`，`tests/` 下的行为回归可单独用 `node --test tests/*.test.js`。
- `plugin_manager` 在本地安装或重新启用前自动检查。单独检查、GUI/linked 操作预检及有界源码查询见 `README.md`「使用」「查询当前宿主源码」。
- 验收真实新会话的引擎、投影和工具时安装一次性 `smoke/` bundle，读固定 smoke result 后移除测试包。`ui-smoke.mjs` 只读已鉴权会话的实际 DOM。`opener/` 用于 Desktop 一次性官方鉴权交接，不输出令牌。

## 目录与约定

- 阈值、会话隔离及配置保存见 `settings.js`、`index.js` 和 [README 的阈值语义](README.md#阈值语义)。各预设的 `thresholdTokens` 是回退值。上游变化时按[预设同步](presets/README.md)核对所有官方预设，重跑测试和新会话 smoke。
- `preset-inspect.js`：Host `Preset.listEntries` Provider。
- `source-inspect.js`：Host `Source.searchFile` Provider，受限检索 DSH 源码根与 `app.asar` 文件。
- `plugin-manager-tools.js`：`plugin_list_compact` 按名过滤并输出摘要。变更仍由官方 `plugin_manager` 处理。
- `compact-inspect.js`：`cordis` 预设的只读 `cordis_inspect_compact`，裁剪 Service/Slots 的大段 schema 与类型展开；完整契约仍用原查询工具。
- `package.json` 中直接 import 的宿主包（含 `@deepseek-ai/*` 和随附的 zod 等第三方包）列入 `peerDependencies`。同版 `devDependencies`、`node_modules/` 和 pnpm lockfile 仅供本地测试。列入 `dependencies` 会加载私有副本，破坏宿主 `BasicCompactionEngine` 继承，仓库根 `scripts/check-source.mjs` 在 CI 拦截。证据见 `D:/agents/run-evidence/dsh-compaction-256k/20261109-peer-dependencies/`。

## 独立安装的子包

- `context-meter/` 负责余量显示、会话弹窗和全局表单。查配置、页面或升级代次看 [README 的验证](README.md#验证)。
- `daily-update-guards/` 包装每日更新 Schedule 与高风险 PowerShell 工具，现役 Agent 与新 Agent 都要验收。
- `agent-reliability/` 负责来源校验、Exa、网页/GenUI 读取与验证、技能去重、本地根层 `glob`、显式 `.git` 发现、提问守卫及截断 SSE 重试归类。先跑子包 `pnpm run check`（已接 CI 与 pre-commit），宿主验收和回滚见 `agent-reliability/README.md`。
