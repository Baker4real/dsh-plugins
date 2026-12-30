# Daily update guards

独立 Host bundle，适配 DSH `0.4.1-alpha.1` 的 `schedule_view`、`schedule_edit`、`pwsh` 和 `job_list`。

- **Native** 通过 `agent/created` 和 `agents.list()` 为新建、恢复和已存活的 Agent 包装其可见的工具。每个包装闭包调用注册前捕获的原定义，随 Agent 或插件卸载释放。
- **PTC** 只有 `run_code` 可以直接调用。守卫通过官方 `tools/execute` 预检嵌套调用，通过 `tools/post-execute` 精简 `inspect(task)` 和 `inspect(jobs)` 默认展示，并保留其他插件已作出的拦截、内容和值替换。程序拿到的结构化值遵循官方输出契约，仍有 `task.prompt` 和完整的作业字段。复制对象、单独读取字段或显式输出原文仍可展示完整数据。

## Schedule 投影与 canonical prompt

两个 Schedule 工具默认展示紧凑任务结果，移除完整 `prompt`，增加 `promptSha256`、`promptBytes` 和最长 80 个 Unicode 字符的单行 `preview`。其他字段及 Schedule 错误结果保持不变。Native 默认返回紧凑值，显式 `full: true` 返回原工具的完整结果。

查看现役启动任务时，守卫按返回的完整任务 ID 的 SHA-256 精确识别，标题和提示路径都不参与身份判断。紧凑结果额外包含规范文件哈希 `canonicalPromptSha256` 和两项独立判断。`promptReferencesCanonical` 检查提示中是否出现完整路径，按空白分隔。`promptMatchesCanonical` 比较提示与文件全文经 `trim()` 规范化后的 SHA-256。现役任务使用短启动指令，正常情况下前者为 `true`，后者为 `false`。核对只读取以下文件，不替换启动指令。

```text
D:/agents/projects/统一环境/docs/automation/daily-update-prompt.md
```

只有旧任务 `schedule-2a8292b0-5876-4d7c-a20a-080f98e18eab` 的 Native `schedule_edit` 保留 `promptFile` 扩展。它只接受该精确 ID、精确路径和 `action: "update"`，不能与内联 `prompt` 同用。现役任务或其他 ID、其他路径、delete 操作均在读取文件及调用原工具前拒绝。`full: true` 也可与合法 `promptFile` 同用，此时只关闭结果投影，不改变 prompt 来源。查看旧任务时不会去读取规范文件。

PTC 的官方绑定不声明 `promptFile`，管线也不允许改写调用参数。传入它会在执行前明确拒绝，避免只更新同一请求中的其他字段。PTC 仍可按原契约传入 `prompt`。两种模式下，只有旧任务的紧凑更新会在写入前读取规范文件，读取失败即中止。

## 后台任务列表

`job_list` 复用原工具的会话作用域。Native 的结果和 PTC 的默认展示只保留 `id` 和 `status`，将 `running` 和 `stopping` 排在前面。使用 `job_output` 和任务 ID 读取详情。

## PowerShell guard

`pwsh` 的原 `execute`、输出、presenter、后台任务、sandbox 与 timeout 参数均直接保留。仅当命令同时满足以下条件时，在调用原 `execute` 前抛 `UnsafeCheckedPowerShellError`（code `UNSAFE_CHECKED_POWERSHELL_COMMANDTEXT`）：

- 包含 `Invoke-CheckedPowerShell` 或 `Invoke-CheckedPowerShell.ps1`；
- `-CommandText "..."` 或 `-CommandText:"..."` 使用双引号；
- 字符串内含未转义的 `$` 变量或 `$()` 子表达式。

错误建议使用 `-ScriptPath`。普通 PowerShell、`ScriptPath`、静态双引号 CommandText、单引号 CommandText，以及用反引号转义的 `$` 均不受阻。

Windows 上，包含 `gh` 与 `--json`、Python（`python`、`python3`、`py`）与独立 `-c`，或 `gh api` 与管道符的调用，会触发 `D:/Codex/.codex/scripts/Invoke-CheckedPowerShell.ps1 -CheckOnly` 的 AST 参数预检。未命中这些标记时不读检查器、不启动预检进程。预检只解析命令，不执行其中的代码。通过后仍将原参数对象交回原工具，工作目录、沙箱、后台、超时和展示保持原有语义。取消时不执行原命令；检查器缺失、超时或不可用时明确失败。错误信息不回显原命令或子进程 argv。

`bare-comma-array` 与 `comments-json-mutually-exclusive` 两种拒绝会另起一行附带修法提示，分别对应未加引号的字段逗号列表及 `gh issue view --comments --json` 互斥参数。`single-quoted-backslash-quote`、`multiline-inline-python` 和 `unguarded-pipe-write` 也附带对应修法，其他诊断原样转述。当前确定性检查覆盖直接 `gh` 调用、分离的 `--json` 参数和已验证的静态语法；带双引号的 executable、`--json=` 及嵌套脚本文本继续由原执行入口处理，不宣称完成通用命令分析。

同一 Agent 的 `pwsh` 包装实例只缓存真实 `-CheckOnly` 的成功解析，最多 32 条，每条自成功起 10 秒有效，命中不续期。缓存只保留命令和检查器内容的 SHA-256 摘要及过期时间，不存命令原文。每次复用前重新读取检查器，内容变化或无法读取时清空缓存并重新预检。拒绝、不可用和取消不写缓存；并发中的预检不合并。缓存不替代宿主审批，也不复用原工具的执行结果。

## 本地检查

使用 Node ESM、`node:test`、fake tool registry 和 fake original definitions 验证包装行为；Windows 原生参数回归会真实启动 PowerShell Core 7 和受检入口的 `-CheckOnly`，只解析命令，不执行其中的 `gh` 或 Python。回归统计真实子进程启动次数，覆盖命中、过期、检查器变化、拒绝和取消；不改磁盘上的检查器。测试不访问真实 Schedule 服务、不读取真实 canonical 文件，也不安装或修改 profile。运行时只依赖宿主已有的 `@deepseek-ai/dsh-tools` peer；本地测试复用仓库根已有的同版本 devDependencies，子 bundle 不声明额外 dependencies 或 devDependencies。

使用 DSH bundled Node/pnpm 在本目录运行：

```powershell
$node = 'C:/Users/WINDOWS/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe'
$pnpm = 'C:/Users/WINDOWS/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.mjs'
& $node $pnpm --dir 'D:/agents/projects/dsh-plugins/dsh-compaction-256k/daily-update-guards' run check
```

便携测试用 `node --import ../../scripts/compat-sdk.mjs --test tests/*.test.js`，从压缩包的开发依赖解析目标 SDK。仓库根 `node scripts/check-compat.mjs --desktop` 使用本机 Electron 运行 `tests/*.integration.js`，覆盖真实 Native 与 PTC 注册表、Agent 生命周期、Node 程序、官方 Schedule 工具和后台任务。调度存储、规范文件及命令执行使用隔离数据。压缩包的 `check` 也聚合此 bundle 的语法和行为测试。
