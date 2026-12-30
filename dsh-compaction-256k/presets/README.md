# 四个 Agent 预设的覆盖与漂移检查

Cordis 按 `preset-<id>` 整体替换 `config`，因此发行物 [cordis.patch.yml](../cordis.patch.yml) 必须包含完整预设。维护源是 `@deepseek-ai/dsh-web-app/presets/*.patch.yml` 加 [overlay.mjs](overlay.mjs) 中的受审差异。生成器从四个 `compaction-basic` 行读取相同的 `thresholdTokens`，仅作发行回退值。日常调整走[会话与全局设置](../README.md#阈值语义)，不改预设。

## 检查和生成

在包根目录使用 Node 24 和已安装的项目依赖。命令均不联网、不改 profile，也不写回补丁。

```powershell
node scripts/preset-sync.mjs check
node --test tests/preset-sync.test.js tests/preset-patch.test.js

# Windows Desktop，$resources 指向可信安装目录下的 resources；入口会等待 Electron Node 退出。
node scripts/preset-sync.mjs check --resources "$resources"
node scripts/preset-sync.mjs generate --resources "$resources" > "$candidate"
```

`$candidate` 必须是单独的新文件，**不要重定向到原补丁**，否则 shell 会在读取阈值前截断它。已有解包的官方包时，可用 `--web-app <含 package.json 和 presets 的包根目录>` 替代 `--resources`。`generate` 必须指定上游，成功时 stdout 只有 YAML。检查成功时 stdout 是 JSON；任何漂移均退出非零。

无参数 `check` 从本地覆盖反向还原四份上游，在内存里核对各自 SHA-256，再正向生成并与签入的覆盖比较。它不能发现尚未提供的宿主变化。指定上游时额外核对包名、版本和预设文件列表，直接使用这些官方文件做生成输入。除 CRLF 统一为 LF 外，注释、顺序、标量格式与 `!!js` 也受校验。加载使用 `loadOverlayPatches`，不执行表达式。测试用 `composeEntries` 验证实际组合，还原引擎并移除本地增量后应与官方配置逐项相同。

## 保留的本地差异

- Host 插入 `compaction-threshold`、`preset-inspect-256k` 和 `source-inspect-256k`。四个预设都为官方压缩引擎增加本地阈值与退避。`minimal`、`chat` 没有其他差异。
- `standard` 和 `ptc` 保留官方 `plugin_manager` 和其 `disabled` 表达式，以及官方 `tool-cordis`。相同启用条件下另加只读清单与本地预检，并加入 `tool-cordis-compact`（DSH 0.4.1 起上游移除独立 `cordis` 预设并将 `tool-cordis` 纳入 `ptc` 与 `standard`）。
- 全部保留官方工具、技能路径、计划模式、子代理设置和 persona。PTC 使用 `tool-registry-ptc`，`standard` 和 `ptc` 均含 `tool-document` 与 `tool-cua`。

升级时先比较新旧官方预设原文，逐项复核上述差异，再更新版本、摘要和需要调整的双向差异。缺失或重复的替换位置会报错，不自动接受新基线。生成到候选文件后审阅差异，再更新发行物并重跑两种检查和目标测试。涉及实际预设变化时，按[包说明](../README.md)另做安装前检查和新会话验收。
