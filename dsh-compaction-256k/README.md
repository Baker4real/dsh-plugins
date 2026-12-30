---
type: readme
title: DSH Compaction 256K
tags: [deepseek-harness, compaction, cordis, plugins]
intent: 维护本机可配置绝对阈值的官方自动压缩扩展、预设与源码 Inspect、插件清单工具和压缩余量 UI，并提供可重复的验收路径。
---
# DSH Compaction 256K

本地插件适配 DeepSeek Harness Desktop 0.4.1-alpha.1。四个官方 Agent 预设（`ptc`/`standard`/`chat`/`minimal`）共用可配置的压缩上限，默认 262,144 tokens。项目还提供 `Preset.listEntries` 与 `Source.searchFile` 只读 Provider、`cordis_inspect_compact`，以及支持 `name` 过滤和 `summary` 的只读工具 `plugin_list_compact`。安装、启停和卸载继续用官方 `plugin_manager`。

`Source.searchFile` 通过 Host 文件 API 检索当前 DSH 源码根内的单个文件，因此可读取 `app.asar` 内路径；路径逃逸、超过 2 MiB 的文件和超过 100 条返回行均被拒绝或限界。

## 阈值语义

同一次压力检查只解析一次目标模型信息，阈值计算和官方压缩引擎使用相同结果。不同检查、切换模型和并发会话不共用该结果。查询期间取消请求，不会进入后续裁剪。

**当前会话**：点击输入框下方的压缩状态。点击数字输入正整数，或选 128K、256K、384K、512K，都会切换到「自定义」。刻度尺按当前用量和预计触发点预览余量。只有点「保存」才会修改本会话，即使数值与全局相同也能固定。选「跟随全局」并保存只清除本会话的独立设置。「取消」、关闭或 Esc 放弃草稿。新会话按自己的 ID 取值，不继承其他会话的独立设置。

在 **插件 → 已安装插件 → 可配置阈值自动压缩** 修改全局值。「恢复默认」恢复 256K，保留单独设置。1K = 1,024 tokens。两个入口均由 `context-meter/` 提供，两个包都要启用。升级后按管理器的 `application` 和 `nextStep` 处理重载，再用新会话核对引擎和余量。

引擎在下一次压力检查时读取已保存的值，四个预设采用相同的优先级，不改变模型的上下文窗口。余量旁显示设定值，百分比按较低的有效预算估算。模型受限时悬停可查看预计触发点。尚无用量时只显示阈值。降低阈值不会立即执行手动压缩。

`thresholdTokens` 只增加一个绝对 token 上限，实际普通压力触发点取它与官方触发点的较小值：

```text
min(thresholdTokens, floor(min(W × thresholdRatio, W − headroomTokens)))
```

其中 `W` 是模型上下文窗口（DSH 0.4 起默认 `thresholdRatio = 0.9`、`headroomTokens = 32768`，不再扣除请求输出上限 `O`，并校验摘要输出空间不低于 `minSummaryTokens`）。小窗口模型由官方预算提前触发。近期对话引用（默认 `retainTail: false`、`quoteRatio = 0.16`、`quoteTokens = 32768`）、工具配对边界、摘要生成和持久化仍由官方 `BasicCompactionEngine` 处理。

### 自动压缩后的余量

从 2.1.0 起，默认沿用 DSH 0.4 官方检查点引用策略（`retainTail: false`，将已回答历史压缩为带 `<recent-messages>` 引用的检查点并按触发点收紧引用长度）；显式开启 `retainTail: true` 且未指定 `retainTokens`/`retainRatio` 时，仍按 1.9.0 自适应策略保留近期原文（目标约 128K～160K，至少保留 16K，防止大窗口默认 `retainRatio: 0.16` 与本地阈值冲突）。两种模式下均保留以下防循环守卫：

- **防止重复。** 每次压力检查至多提交一次摘要。只有旧摘要可选时跳过。旧摘要后可一起压缩的新内容少于 16K 时，等有更多内容再试，达到官方压力点可提前尝试。官方对图片卸载等情况的恢复机制保留。
- **写入前核对收益。** 不含引用的基础摘要至少要省下选中内容的 20% 或 16K，取较小值；官方引用长度也会相应收紧。不够时保留原文，记录失败。取消不会进入冷却。
- **失败后退避。** 同一会话、模型和阈值下，压力再增加约 16K 或到达官方压力点才重新尝试。降回阈值以下会清除失败记录。退避只存在于当前引擎内存中。

手动 `/compact`、真实溢出恢复和切换模型的严格检查保持原路径。显式的 `retainTail: true` 配合 `retainTokens` 或 `retainRatio`（包括显式的 `0.16`）仍优先。`retainTail: true` 时固定保留量达到绝对上限会在加载时标出配置位置；模型切换时若仅本地上限造成默认保留预算越界，按有效触发点的 16% 向下取整。官方原有预算与 `minSummaryTokens` 冲突仍由引擎报告。

例如需要开启原文尾部保留并固定保留 32K 时，可在引擎行中指定以下配置。

```yaml
- id: compaction-basic
  name: "@local/dsh-compaction-256k"
  config:
    thresholdTokens: 131072
    retainTail: true
    retainTokens: 32768
```

读取顺序：`sessionThresholds[SHA256(session.id)]` → `thresholdK` → 预设的 `thresholdTokens`。前两项由 DSH 的 `compaction-threshold` 配置表单持久化。每次编辑只写目标路径，使用修订号防止覆盖并发更改。`data-compaction-scope` 标明 `session` 或 `global`；`data-compaction-configured` 为设定值，`data-compaction-threshold` 为估算触发点，单位均为 tokens。

## 同步官方预设

宿主整棵替换预设，因此保留可直接安装的完整 YAML，维护差异集中在 `presets/overlay.mjs`。`node scripts/preset-sync.mjs check` 离线校验四个预设的上游指纹和往返生成结果。`node scripts/preset-sync.mjs check --resources <Desktop resources>` 从已安装的 Web 包读取官方版本和四个源文件再作比对。两者均不修改 profile。

升级时先审阅上游差异，确认版本、指纹和本地覆盖的变更，再用 `node scripts/preset-sync.mjs generate --resources <Desktop resources>` 将候选输出到标准输出，或加 `--write`（/ `--out <file>`）由 Node 直接以 UTF-8 LF 写出，避免 shell 重定向或 `Out-File` 破坏换行。不把标准输出重定向到输入补丁本身。四处回退值保持一致，未知的新增预设或未核对的上游改动会阻止生成。引擎继承官方依赖和会话事务，但绝对上限与退避仍需适配官方内部 `compactPressure` 路径，因此版本固定到已验证的预发布版。升级时复测真实宿主的步骤事件、模型切换和公开服务。

## 压缩余量 UI

`context-meter/` 是独立 bundle。`compactionSettings` 第 5 版检查点保存会话 ID、预设、路由、输出上限、模型窗口、进行中的压缩 ID 和最近失败类别。旧检查点按宿主协议从日志重放。`compaction/start` 和 `compaction/end` 按 ID 配对，错误只保留分类或 HTTP 状态码。重试门槛仅从当前会话引擎读取，按模型和有效阈值匹配，不写入缓存。

输入框下方会区分「已达阈值」「正在压缩」「上次压缩失败」「等待重试」和「可重试」。等待期间点开可查看估计还需增加的用量，空闲时可以发送 `/compact`。仅有历史失败记录时不推断正在等待。保存阈值不会主动发起压缩。

余量插件 1.6.1 直接复用 DSH `ui-primitives` 的提示、按钮、状态点、弹窗、分段选择、输入、图标、预设胶囊和全局设置表单。分段选择支持方向键，编辑数值会切到「自定义」。本地保留按压缩触发点计算的刻度尺、阈值继承、校验和保存冲突处理。官方模型窗口占用率与压缩触发点的分母不同。升级宿主时核对共享控件的 Client 导出。

Host 与引擎使用同一份 `context-meter/budget.js`。Client 订阅已接受的配置，使用 `contextPressure` 的用量和模型上限刷新余量。窗口未知或预算无效时不显示百分比，关闭自动压缩或预设没有本地引擎时不显示控件。官方用量项继续按模型窗口显示占用。历史请求未写入输出预留时按 0 估算，可能晚于引擎触发。

## 每日更新工具守卫

`daily-update-guards/` 是独立 Host bundle：以同名 scoped registration 包装现有 `schedule_view`、`schedule_edit` 和 `pwsh`，提供每日更新 prompt 的 compact/full 投影、唯一 canonical 文件读取边界、高风险 `-CommandText` 拦截，以及直接 `gh` 调用的确定性参数预检。语法范围、检查命令和回归见[子包说明](daily-update-guards/README.md)。

## 来源与读取保障

[agent-reliability](agent-reliability/README.md) 是独立 Host bundle，校验模型响应中的来源引用、复用当前已配置的 Exa 搜索并报告健康状态、提供有界网页章节读取及 GenUI 核心/高级分层读取。通过官方工具安装该目录；检查命令为该目录的 `pnpm run check`。技能读取使用结果投影，保留原生 `skill` 身份与技能目录；完整同版本正文仍在有效上下文时返回短回执，`skill_reload` 强制重读全文。GenUI 核心与分段读取保留，部分内容不作为全文去重证据。

## 使用

通过 `plugin_manager` 安装项目根目录，提供压缩引擎、Inspect 和清单工具；需要余量 UI 时再单独安装 `context-meter/`。已有会话何时换用新配置见 `D:/Codex/.codex/docs/agent-guidance/host-runbook/dsh-compaction.md`「先确定作用域」；验收必须包含新会话。不要直接编辑 profile 的 `package.json` 或 `cordis.patch.yml`。

`standard` 和 `ptc` 在官方 `plugin_manager` 旁增加 `plugin_list_compact`。通过 Agent 工具安装项目根、`context-meter/` 或 `daily-update-guards/`，或重新启用相应 bundle 或插件行时，`tools/execute` 中间件会核对运行中和磁盘上的宿主版本、测试依赖以及精确版本 pin，再用 bundled Node/pnpm 执行 `check`。检查失败会阻止调用，检查通过后原样返回官方工具的审批和操作结果。`agent-reliability/` 按其[独立检查](agent-reliability/README.md#使用与验证)验收。关闭、卸载和其他包不受预检阻挡。

升级前先运行下面的独立检查，避免先卸载旧包后才发现检查失败。官方 GUI 直接切换、手工操作和 linked 源码改动不经过本项目的 Agent 工具，也先运行此入口；linked 安装下 bundle 自己的 `cordis.patch.yml` 不在宿主的配置监听里，改了不会重新协调，要等一次 `plugin_manager` 操作或重启 DSH 才生效。检查只证明该时点的源码和运行时，线上验收仍按下节进行。

```powershell
$desktop = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness'
$node = "$desktop/resources/runtime/primary-runtime/dependencies/node/bin/node.exe"
& $node 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/scripts/dsh-desktop.mjs' check --resources "$desktop/resources"
```

命令在独立 Electron Node 进程中只读宿主 ASAR，不启动桌面窗口或写 profile。它用 bundled Node 运行项目测试，再加载桌面自带的 Cordis、会话、计量器和压缩引擎。输出 JSON 包含宿主和依赖版本，`pressure.preStep` 与 `pressure.service` 分别记录步骤事件和公开服务的结果。两条路径都要在第一次检查时只请求一次摘要、保留最后一条输入、再次检查时跳过，只有旧摘要可选时请求数必须为零。模型返回固定文本，任一检查失败时命令退出非零。判断已运行的桌面进程是否采用该版本，仍要核对启动时间和实际会话。

## 排查长会话反复压缩

在当前会话的环境中，从本包目录运行以下命令。Python 3.14+ 通过已安装的 `retro` 技能读取多帧 zstd。默认精确匹配 `DSH_HOME` 下的 `DSH_SESSION_ID`。用 `--session <完整 ID>` 指定另一个获准检查的会话。匹配数必须为一，找不到时检查会话归档位置。

```powershell
py -3.14 -B scripts/pressure_history.py --limit 5
```

`recent` 返回最近 1～20 次闭合事务。`hasError` 表示结束事件附带错误，可能包括取消。核对写入看 `replaced`。`committed` 统计有对应替换的事务，`checkpointOnly` 只计其中仅改写一份旧摘要的次数。`withoutReplacement`、`unclosed` 和 `unmatchedEnds` 分列缺失替换和配对不完整的情况。时间戳缺失时该次 `durationMs` 为 `null`，计入 `unknownDurations`。总耗时只合计时间有效的事务。`medianGapMs` 只比较同一轮相邻步骤，包含工具和模型等待。

`before`、`after` 取同一轮前后请求输入量（含缓存读写），缺失时为 `null`。连续多次压缩可能共用同一对请求，不能逐次相加或据此反推触发瞬间的估算量。诊断不输出消息、工具参数或错误正文。`pnpm run test:history` 用合成事件验证统计和会话选择，不需要真实会话。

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

`ptc` 和 `standard` 预设注册只读工具 `cordis_inspect_compact`，支持 `Service.listService` 和 `Slots.listSubTree`。指定服务或 Slot 根只会缩小范围，仍只返回方法名或扁平导航字段。查单个方法契约用 `Inspect.method`，查完整 props 和 occupants 用 `cordis_inspect` 的 `query`。其他 Provider 会明确拒绝。若单行就超过预算，增大 `maxBytes` 后从原 `offset` 重试。

两套查询入口共用 [DevTools 的分页与投影实现](../dsh-progress-guard/devtools/inspect-core.js)，各包独立分发。改动源文件后从仓库根运行 `node scripts/sync-inspect.mjs --write` 更新本包副本，`node scripts/check-source.mjs` 会检查两者一致性。

## 验证

- 完整门禁：使用 DSH bundled Node 24+ 运行 `pnpm run check`，覆盖主 bundle、`context-meter/`、`daily-update-guards/`、`smoke/` 的语法和全部测试。仓库 CI 的 `compaction-tests` job 在 windows-latest 用普通 Node 24 跑 `tests/`；`local-bundle-check` 的 5 个测试需要 DSH 自带的 Node 和 pnpm，在普通 Node 下标为跳过。`daily-update-guards/tests/` 的原生预检要调用本机的 `D:/Codex/.codex/scripts/Invoke-CheckedPowerShell.ps1`，不进 CI。这两部分只有本地完整门禁会跑。
- Host `Preset.listEntries` 按 `name: @local/dsh-compaction-256k` 查四个预设的引擎和回退值。Host `Config.listConfigs` 按 `name: @local/dsh-compaction-256k/settings` 查配置入口，由此取得 `packageDir` 供根包 `Deployment.preflight` 的 `installedDirectory` 使用。根包只在预设内挂载，直接查根包 Config 可能为空。页面注册看 `conversation.composer.dock` 和 `plugins.bundle.config`，再单独验证控件可见性。
- 查询 Client API：先用 `Inspect.method` 预查，`Service.listService` 的精确参数是 `service`。当前版本的 `configForms` 可能不在目录中，直接按 `SourceNav` 查 `@deepseek-ai/dsh-client-ui-settings` 的 `src/client/config-form-types.ts`，配置槽归属由 `SourceNav.slot` 定位。不要把包级槽的 `form` 当成必传参数。
- 遇到余量一直显示 0% 或前端已更新、状态却缺失时，先查 `Deployment.preflight` 的 `summary: true`，再查目标会话和页面。`restart-required` 需要完整重启后重新观察目标会话。`node --test tests/context-meter.test.js tests/threshold-acceptance.test.js` 覆盖旧检查点回放、混载和状态检查。
- `node scripts/dsh-desktop.mjs projections --session $env:DSH_SESSION_ID` 精确读取当前会话缓存。`matched=0` 表示未命中，勿改用最新会话代替。`compactionVersion` 只说明该缓存最近写入的投影版本。第 5 版不缓存阈值，确认设定看页面 `data-compaction-configured` 和作用域。压缩结果按[历史事务](#排查长会话反复压缩)复查。批量排查可省略 `--session`，按需加 `--since <ISO 时间>` 和 `--limit 1..50`。
- 新会话：安装 `smoke/` 下的一次性 bundle，读取 `D:/agents/run-evidence/dsh-compaction-256k/smoke-result.json`，然后移除 smoke bundle。结果覆盖 Host 引擎、真实 `compactionSettings` 投影，以及紧凑 Inspect 相对原工具的字符缩减；任一失败都不能验收。
- Retro Host 回归：`smoke/retro/` 新建独立 Agent，不向模型发请求。验证原生技能目录、完整正文→重复短回执→显式重载、原生定义身份及命令预检正负控制，结果写入 `D:/agents/run-evidence/dsh-compaction-256k/retro-smoke.json`。通过 `plugin_manager` 安装后读取结果，再移除 fixture。只有本次 `status: pass` 表示通过。fixture 是一次性验收工具，省略库存 locale 和图标。
- 真实 UI 在 Desktop 用 `Page.inspect` 确认实际 origin/path，再在同一会话用 `dsh_page` 分别查 `button[data-compaction-state]` 和已打开的 `[role=dialog][aria-modal=true] [data-compaction-editor=session]`。有授权的浏览器测试页通过已连接的本机代理运行 `node smoke/ui-smoke.mjs <origin/path> --scope global --thresholdK 256`，需唯一页面、已有用量且余量可见。统计栏换样式时，移开指针并加 `--typography`，与同栏原生上下文按钮比较字体、字号、字重、行高及常态颜色。打开弹窗后加 `--dialog` 检查模式、数值、按钮同排。脚本只读，不打开页面或记录聊天内容。验证保存时，在隔离会话保存自定义值，重载后用 `--scope session --thresholdK <值>` 回读，再确认另一个会话未变，最后恢复原设置。

完整维护步骤见 `D:/Codex/.codex/docs/agent-guidance/host-runbook/dsh-compaction.md`。
