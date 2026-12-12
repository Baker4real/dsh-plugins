---
type: readme
title: DSH Compaction 256K
tags: [deepseek-harness, compaction, cordis, plugins]
intent: 维护本机可配置绝对阈值的官方自动压缩扩展、预设与源码 Inspect、插件清单工具和压缩余量 UI，并提供可重复的验收路径。
---
# DSH Compaction 256K

这是 DeepSeek Harness desktop profile 的本地插件项目，包含四个 Agent 预设共用的可配置阈值压缩引擎、`Preset.listEntries` 与 `Source.searchFile` 只读 Provider、紧凑版 `cordis_inspect_compact`，以及支持 `name` 过滤和 `summary` 的 `plugin_manager` 实现。包名保留 `256k` 以维持现有安装身份，默认阈值仍为 262,144 tokens。

`Source.searchFile` 通过 Host 文件 API 检索当前 DSH 源码根内的单个文件，因此可读取 `app.asar` 内路径；路径逃逸、超过 2 MiB 的文件和超过 100 条返回行均被拒绝或限界。

## 阈值语义

同一次压力检查只解析一次目标模型信息，阈值计算和官方压缩引擎使用相同结果。不同检查、切换模型和并发会话不共用该结果。查询期间取消请求，不会进入后续裁剪。

**当前会话**：点击输入框下方的「压缩剩余」。直接输入正整数会选中「自定义」，右侧显示换算后的 tokens。点「保存」后显示「本会话 128K」等字样；即使数值与全局相同也能固定。选「跟随全局」并保存只清除本会话的独立设置。「取消」或 Esc 放弃草稿。新会话按自己的 ID 取值，不继承其他会话的独立设置。

**全局默认**：在 **插件 → 已安装插件 → 可配置阈值自动压缩** 修改全局值，「恢复默认」恢复 256K，不清除单独设置。1K = 1,024 tokens。两个入口均由 `context-meter/` 提供，两个包都要启用。首次升级后完整退出并重开 DSH，使已缓存的引擎和设置代码换代。

新版引擎在下一次压力检查时读取已保存的值，四个预设采用相同的优先级，不改变模型的上下文窗口。余量旁显示设定值，百分比按较低的有效预算估算；模型受限时悬停可查看预计触发点。尚无用量时只显示阈值。降低阈值不会立即执行手动压缩。

`thresholdTokens` 只增加一个绝对 token 上限，实际普通压力触发点取它与官方触发点的较小值：

```text
min(thresholdTokens, floor(min(W × thresholdRatio, W − O − headroomTokens)))
```

其中 `W` 是模型上下文窗口，`O` 是有效请求的输出预留。工具结果裁剪、摘要、重试、真实溢出恢复和 `/compact` 继续由官方 `BasicCompactionEngine` 处理。小窗口模型由官方预算提前触发。

保留量必须严格小于有效触发点。仅当官方预算原本有效、本地绝对上限导致默认保留量越界时，才按有效触发点的 16% 向下取整。固定保留量达到绝对上限会在加载时标出配置位置。显式的 `retainTokens` 或 `retainRatio`（包括显式的 `0.16`）不自动改写；依赖窗口或输出预留的显式冲突、官方预算本身的冲突仍由官方引擎报告，不能切换到预算冲突的模型。

例如 1,048,576 窗口、65,536 输出预留和 128K 阈值下，原默认保留量为 157,286，新版自动调为 20,971。若希望明确保留固定长度，可在引擎行中指定：

```yaml
- id: compaction-basic
  name: "@local/dsh-compaction-256k"
  config:
    thresholdTokens: 131072
    retainTokens: 32768
```

读取顺序：`sessionThresholds[SHA256(session.id)]` → `thresholdK` → 预设的 `thresholdTokens`。前两项由 DSH 的 `compaction-threshold` 配置表单持久化。每次编辑只写目标路径，使用修订号防止覆盖并发更改。`data-compaction-scope` 标明 `session` 或 `global`；`data-compaction-configured` 为设定值，`data-compaction-threshold` 为估算触发点，单位均为 tokens。

## 同步官方预设

宿主整棵替换预设，因此保留可直接安装的完整 YAML，维护差异集中在 `presets/overlay.mjs`。`node scripts/preset-sync.mjs check` 离线校验四个预设的上游指纹和往返生成结果；`node scripts/preset-sync.mjs check --resources <Desktop resources>` 从已安装的 Web 包读取官方版本和四个源文件再作比对。两者均不修改 profile。

升级时先审阅上游差异，确认版本、指纹和本地覆盖的变更，再用 `node scripts/preset-sync.mjs generate --resources <Desktop resources>` 将候选输出到标准输出，审阅后再更新工作区补丁。不把标准输出重定向到输入补丁本身。四处回退值保持一致；未知的新增预设或未核对的上游改动会阻止生成。

## 压缩余量 UI

`context-meter/` 是独立 bundle。`compactionSettings` 第 3 版检查点保存会话 ID、预设名、路由、`request/header` 的输出上限和匹配的 `request/context` 窗口。旧检查点按宿主协议从日志重放，恢复时按当前设置重算。Host 与引擎使用同一份 `context-meter/budget.js`。Client 订阅已接受的配置，在会话空闲时也可使用 Host 传来的模型上限刷新余量。窗口未知或预算无效时只显示阈值，关闭自动压缩时不显示。用量来自 `contextPressure`，达到阈值时显示 0%。历史请求未写入输出预留时按 0 估算，可能晚于引擎触发。

## 每日更新工具守卫

`daily-update-guards/` 是独立 Host bundle：以同名 scoped registration 包装现有 `schedule_view`、`schedule_edit` 和 `pwsh`，提供每日更新 prompt 的 compact/full 投影、唯一 canonical 文件读取边界、高风险 `-CommandText` 拦截，以及直接 `gh` 调用的确定性参数预检。语法范围、检查命令和回归见[子包说明](daily-update-guards/README.md)。

## 来源与读取保障

[agent-reliability](agent-reliability/README.md) 是独立 Host bundle，校验模型响应中的来源引用、复用当前已配置的 Exa 搜索并报告健康状态、提供有界网页章节读取及 GenUI 核心/高级分层读取。通过官方工具安装该目录；检查命令为该目录的 `pnpm run check`。技能读取使用结果投影，保留原生 `skill` 身份与技能目录；完整同版本正文仍在有效上下文时返回短回执，`skill_reload` 强制重读全文。GenUI 核心与分段读取保留，部分内容不作为全文去重证据。

## 使用

通过 `plugin_manager` 安装项目根目录，提供压缩引擎、Inspect 和清单工具；需要余量 UI 时再单独安装 `context-meter/`。已有会话何时换用新配置见 `D:/Codex/.codex/docs/agent-guidance/host-runbook/dsh-compaction.md`「先确定作用域」；验收必须包含新会话。不要直接编辑 profile 的 `package.json` 或 `cordis.patch.yml`。

本项目提供的 `plugin_manager` 在安装项目根、`context-meter/` 或 `daily-update-guards/`，以及重新启用相应 bundle 或插件行之前，自动执行本地检查：确认工具注册时捕获的宿主版本与磁盘版本一致，核对实际宿主包、本地测试包和精确版本 pin，再使用 bundled Node/pnpm 执行现有 `check`。失败时管理调用不执行，成功结果含 `localValidation`。`agent-reliability/` 不在这组预检内，按其[独立检查](agent-reliability/README.md#使用与验证)验收；关闭、卸载和其他包不受预检阻挡。

升级前先运行下面的独立检查，避免先卸载旧包后才发现检查失败。官方 GUI 直接切换、手工操作和 linked 源码改动不经过本项目的 Agent 工具，也先运行此入口；linked 安装下 bundle 自己的 `cordis.patch.yml` 不在宿主的配置监听里，改了不会重新协调，要等一次 `plugin_manager` 操作或重启 DSH 才生效。检查只证明该时点的源码和运行时，线上验收仍按下节进行。

```powershell
$desktop = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness'
$node = "$desktop/resources/runtime/primary-runtime/dependencies/node/bin/node.exe"
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' check --resources "$desktop/resources"
```

命令在独立 Electron Node 进程中只读宿主 ASAR，随后运行项目测试，不启动桌面窗口或写 profile。成功输出带宿主版本、bundled Node 版本和测试依赖版本的 JSON；失败退出非零。内部会移除子测试进程的 `ELECTRON_RUN_AS_NODE`，并让 `check` 中的裸 `node` 解析到 bundled Node。

## 查询当前宿主源码

DSH 内使用现有 Host `Source.searchFile`。Codex 未暴露该 Provider 时，通过同一个 Electron Node 方式调用 `scripts/dsh-inspect.mjs`；先查实际 manifest 的 `exports`/`types`/`main`，用 `files` 确认文件真的在包里，再搜索或按行读取。manifest 声明的文件不一定随安装包发布：0.2.2-rc.1 的 `@deepseek-ai/dsh-session-projection` 在 `exports` 里写了 `./lib/types/index.d.ts`，包里的 `lib/types/` 只有 `index.js` 和 `types.js`。

```powershell
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' manifest --resources "$desktop/resources" --package '@deepseek-ai/dsh-session-projection'
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' files --resources "$desktop/resources" --package '@deepseek-ai/dsh-session-projection' --directory 'lib' --limit 50
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' search --resources "$desktop/resources" --package '@deepseek-ai/dsh-session-projection' --file 'lib/index.js' --pattern 'viewSchema' --max-matches 3 --context 1
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' read --resources "$desktop/resources" --package '@deepseek-ai/dsh-session-projection' --file 'lib/index.js' --start-line 1 --max-lines 80
```

四个命令都以包目录为边界，单文件最多 2 MiB，每行最多 500 字符，总 JSON 最多 50,000 字符。`search` 返回最多 100 行，`--context` 只接受 0–5，`totalMatches` 与 `truncated` 说明省略情况；`files` 按名字排序，每页最多 100 项，用 `nextOffset` 翻页；`read` 每次最多 200 行，用 `nextLine` 续读。每个命令只接受自己的参数，带了别的命令的参数直接报错。路径、包名、参数或读取失败均退出非零；真实零命中返回空数组。只读工具不访问 profile、cookie 或会话历史，也不解包、替换官方产物。

## 紧凑 Inspect

`cordis` 预设注册只读工具 `cordis_inspect_compact`，支持 `Service.listService` 和 `Slots.listSubTree`。指定服务或 Slot 根只会缩小范围，仍只返回方法名或扁平导航字段。查单个方法契约用 `Inspect.method`，查完整 props 和 occupants 用 `cordis_inspect_query`。其他 Provider 会明确拒绝。若单行就超过预算，增大 `maxBytes` 后从原 `offset` 重试。

两套查询入口共用 [DevTools 的分页与投影实现](../dsh-progress-guard/devtools/inspect-core.js)，各包独立分发。改动源文件后从仓库根运行 `node scripts/sync-inspect.mjs --write` 更新本包副本，`node scripts/check-source.mjs` 会检查两者一致性。

## 验证

- 完整门禁：使用 DSH bundled Node 24+ 运行 `pnpm run check`，覆盖主 bundle、`context-meter/`、`daily-update-guards/`、`smoke/` 的语法和全部测试。仓库 CI 的 `compaction-tests` job 在 windows-latest 用普通 Node 24 跑 `tests/`；`local-bundle-check` 的 5 个测试需要 DSH 自带的 Node 和 pnpm，在普通 Node 下标为跳过。`daily-update-guards/tests/` 的原生预检要调用本机的 `D:/Codex/.codex/scripts/Invoke-CheckedPowerShell.ps1`，不进 CI。这两部分只有本地完整门禁会跑。
- 运行态：Host `Preset.listEntries` 按 `name: @local/dsh-compaction-256k` 查四个预设的引擎和回退值。Host `Config.listConfigs` 按 `name: @local/dsh-compaction-256k/settings` 查配置入口，由此取得 `packageDir` 供根包 `Deployment.preflight` 的 `installedDirectory` 使用。根包只在预设内挂载，直接查根包 Config 可能为空。页面注册看 `conversation.composer.dock` 和 `plugins.bundle.config`，不等于控件已可见。
- 查询 Client API：先用 `Inspect.method` 预查，`Service.listService` 的精确参数是 `service`。当前版本的 `configForms` 可能不在目录中，直接按 `SourceNav` 查 `@deepseek-ai/dsh-client-ui-settings` 的 `src/client/config-form-types.ts`，配置槽归属由 `SourceNav.slot` 定位。不要把包级槽的 `form` 当成必传参数。
- 混载检查：`node --test tests/threshold-acceptance.test.js` 用上一版预算模块的导出面加载两个入口，并对比余量、会话作用域及弹窗证据。此检查随已有测试运行；遇到 `restart-required` 仍须重启后验证真实运行代次。
- 会话投影：`node scripts/dsh-desktop.mjs projections [--since <ISO 时间>] [--limit 1..50]` 只读 `$DSH_HOME`（默认 `~/.dsh`）下的会话缓存。第 3 版不缓存阈值，确认当前设定应核对页面 `data-compaction-configured`、作用域及实际会话。会话日志是多帧 zstd，读取用支持多帧的工具。
- 新会话：安装 `smoke/` 下的一次性 bundle，读取 `D:/agents/run-evidence/dsh-compaction-256k/smoke-result.json`，然后移除 smoke bundle。结果覆盖 Host 引擎、真实 `compactionSettings` 投影，以及紧凑 Inspect 相对原工具的字符缩减；任一失败都不能验收。
- Retro Host 回归：`smoke/retro/` 是无模型请求的一次性 fixture，验证原生技能目录、完整正文→重复短回执→显式重载、原生定义身份及命令预检正负控制，结果写入 `D:/agents/run-evidence/retro-improvements/20261111/host-smoke.json`。通过 `plugin_manager` 安装后读取结果，再移除 fixture。旧 Host 仍缓存旧模块时保留 `pending-runtime-reload`；须在新 Host 重跑，不以包文件或 applied 状态代替运行代次。fixture 是一次性验收工具，省略库存 locale 和图标。
- 真实 UI：Desktop 用 `Page.inspect` 确认实际 origin/path，再在同一会话用 `dsh_page` 分别查 `button[data-compaction-configured][data-compaction-scope]` 和已打开的 `dialog[open] [data-compaction-editor=session]`。有授权的浏览器测试页通过已连接的本机代理运行 `node smoke/ui-smoke.mjs <origin/path> --scope global --thresholdK 256`，需唯一页面、已有用量且余量可见。打开弹窗后加 `--dialog` 检查模式、数值、按钮同排。脚本只读，不打开页面或记录聊天内容。仅布局通过不证明写入：在隔离会话保存自定义值，重载后用 `--scope session --thresholdK <值>` 回读，再确认另一个会话未变，最后恢复原设置。

完整维护步骤见 `D:/Codex/.codex/docs/agent-guidance/host-runbook/dsh-compaction.md`。
