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

无参数 `check` 从本地覆盖反向还原四份上游，在内存里核对各自 SHA-256，再正向生成并与签入的覆盖比较；它不能发现尚未提供的宿主变化。指定上游时额外核对包名、版本和预设文件列表，直接使用这些官方文件做生成输入。除 CRLF 统一为 LF 外，注释、顺序、标量格式与 `!!js` 也受校验。加载使用 `loadOverlayPatches`，不执行表达式。测试用 `composeEntries` 验证官方插入行和本地覆盖可以实际组合。

## 保留的本地差异

- Host 插入 `compaction-threshold`、`preset-inspect-256k` 和 `source-inspect-256k`。四个预设改用本地压缩引擎；`minimal` 没有其他功能差异。
- `standard`、`ptc`、`cordis` 使用本地插件管理工具，沿用原 `disabled`；不设 `tool-subagent-control.config.interrupt: false`。共享计划段落，省去 rc.5 关于跨模式工具目录和 `todo_write` 的一段。
- `standard`、`ptc` 不引入 `tool-office`；`standard` 省去官方 `customSkillDirs`。
- `cordis` 保留精简的 persona，添加 `tool-cordis-compact`，保留官方技能路径表达式。

升级时先比较新旧官方四份原文，逐项复核上述差异，再更新版本、摘要和需要调整的双向差异。缺失或重复的替换位置会报错，不自动接受新基线。生成到候选文件后审阅差异，再更新发行物并重跑两种检查和目标测试。涉及实际预设变化时，按[包说明](../README.md)另做安装前检查和新会话验收。
