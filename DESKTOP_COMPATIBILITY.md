---
type: reference
title: Desktop 现役宿主兼容矩阵与契约回归
tags: [deepseek-harness, desktop, compatibility, ci]
intent: 核对自有插件的 DSH 版本、CI 覆盖和本机 Electron 门禁，区分 SDK 回归与真实宿主验收。
---

# Desktop 兼容矩阵

[矩阵定义](scripts/compat-matrix.mjs)维护 DSH `0.3.0-rc.3` 和自有 bundle 的目录、包名与 Client 边界。新增包时同步登记。[覆盖测试](scripts/compat-matrix.test.mjs)将矩阵与 Git 可见的 bundle 清单比对，包括未跟踪的新包。只有明确列出的夹具和独立运行 CI 的上游子代理工作台不参与比对。旧失败红点保留单独的构建与行为回归，矩阵确认现版拒绝加载该旧包，避免干扰官方 `completionFailed`。

## 检查入口

先对照 profile 的依赖和已选择列表，保留关闭项。宿主刚升级时先运行只读探针 `node scripts/dsh-upgrade-probe.mjs`（自动经 Electron Node 模式读取打包 `app.asar`），一次列出当前 DSH 与 `cordis`/`schemastery`/`zod` 版本、五个预设指纹漂移、`dsh-hmr` 方法行号、内置 `upgrade-guide` 变更项与内置 `pnpm` 路径；细查包内源码再用 `dsh-compaction-256k/scripts/dsh-inspect.mjs`。`plugin_list_compact` 支持 `action: "list_bundles"`、`summary: true` 和按 `name` 筛选。该工具缺失时，优先汇总 `Invoke-DshHostUpgradePreflight.ps1` 输出的原始 JSON。需要确认安装来源、开关或运行行时，用官方 `plugin_manager` 的 `list_bundles` 或 `list_plugins` 按 `offset` 和 `limit` 小页核查。两者均不支持 `name`。

```sh
node scripts/compat-report.mjs REPORT.json [OFFSET]
node scripts/compat-report.mjs --compare BEFORE.json AFTER.json [OFFSET]
```

长时间盘点时，开始和结束各保存一份预检到仓库外。`--compare` 比对宿主版本和归档路径、profile 路径、选用包顺序、各包解析路径与版本约束、补丁结果。`changed` 列出增删和记录有变化的包名，单纯重排见 `selectionChanged`。按 `nextOffset` 续读变动和拒绝项。`selected` 包含预检选中的内置包。原始报告留在本机。

退出 0 表示预检通过，1 表示有拒绝或前后发生变化，2 表示输入或执行错误。`status: changed` 时按最新清单重查受影响项，再比对两份稳定报告。`after` 保留末次预检结论。两次预检只覆盖报告中可观察的差异，无法发现同路径同版本的源码替换或两次采样间已恢复的变化。

版本预检后还要看安装回执、Host 激活、Client 和新会话。诊断插件未启动时用官方 `cordis_inspect` 查 `Runtime.getVersion`，用 `Config.listConfigs` 按 `name` 查询，确需包路径或 schema 时才按 `entry` 展开。客户端只查目标插槽。诊断扩展可用时优先用 `LocalRuntime.status` 和 Client `Runtime.status` 限定包与注册项。链接包会在重新组合时读到其他包的变动，先声明宿主 peer 并完成对应代码和测试，再申请重新加载。

定位旧版本断言时，先查矩阵、包清单和 `*.{js,mjs,cjs}`，锁文件交给 SDK pin 检查。检索[宿主源码](dsh-compaction-256k/README.md#查询当前宿主源码)时，`search --pattern` 接收 Unicode 正则；查方法用方法名，匹配左括号时写 `\(`。

从 Git 工作树根用 Node 24 运行。命令不安装依赖；压缩主包和可靠性子包分别使用各自锁文件安装的开发依赖。三个入口独立运行，任一失败都应保留失败结果。

```sh
node scripts/check-compat.mjs
node scripts/check-compat.mjs --reliability-pins
node scripts/check-compat.mjs --desktop
```

1. **便携矩阵**只需压缩主包的开发依赖。使用实际 `dsh-app-boot` 解析各包补丁并求值，不传豁免；另独立检查 DSH peers，避免 `engines.dsh` 优先级遮住过期声明。未声明 DSH 范围只代表没有这项限制。补丁插入项、主入口与 Client 入口须存在且在 `files` 内。行为测试的 [SDK 加载器](scripts/compat-sdk.mjs)从主包和 `dsh-tools` 的 peer 中解析同一套目标版本，既不创建根依赖，也不改插件解析规则。
2. **可靠性 pin 核对**在可靠性子包安装后执行，逐个比对声明、实际解析版本和矩阵目标。便携矩阵重放提问守卫和搜索参数测试。独立子包执行完整 SDK 回归，第三个入口再用 ASAR 重跑。
3. **本机 Desktop**需要 Windows 上已安装的 Electron、对应资源目录和项目既有本机检查前提。设置 `DSH_DESKTOP_EXE` 指向实际 `DeepSeek Harness.exe`，Harness 内可沿用 `DSH_NODE_EXECUTABLE`。默认读取同级 `resources`，可通过 `DSH_DESKTOP_RESOURCES` 明确指定匹配目录。先核对 ASAR 中 CLI、SDK 与 Client 注入包版本并导入各包 Host 入口，再检查用户文本解析、五个上游预设、可靠性、技能目录守卫、日更守卫、进度、DevTools 和目标等待。目标等待使用官方 `conversation.chat.turnTail`，无需修改 Chat 安装包。

桌面检查按组串行运行。某组因旧版本断言退出时，其他独立组继续检查，任何一组失败都会使总命令失败。查看末尾 JSON 中的 `groups` 区分版本拒绝和行为失败。组内未执行到的测试没有验收结论。缺少宿主配置或工作树输入改变时停止，先核实环境再重跑。

使用共享控件的 Client 在 `dsh.client.inject` 中声明 `@deepseek-ai/dsh-client-ui-primitives`，从该包的 `/client` 入口加载。便携矩阵检查入口中直接使用 `require` 的声明。桌面矩阵使用安装版导出和 React 静态渲染验证全局阈值输入、重置、只读状态及等待提示。静态渲染无法验证浏览器焦点或布局，按[绑定真实页面验收](dsh-progress-guard/docs/plugin-small-change.md#绑定真实页面验收)另查。

只改等待提示时，从仓库根运行 `node dsh-progress-guard/goal-wait/scripts/check.mjs --chat-only`。该入口为聊天测试装配 Electron 和官方模块加载器，直接用 `node --test` 跑聊天文件会缺少宿主依赖。

## 行为覆盖

| 自有 bundle | 普通 CI | 本机补充 |
| --- | --- | --- |
| 压缩引擎、余量表 | 主包测试含五预设、预算和投影。`node scripts/preset-sync.mjs check` 离线核对生成结果 | 对照桌面预设源，使用 ASAR 的引擎和投影模块重跑测试，安装预检仍按[主包说明](dsh-compaction-256k/README.md)执行 |
| 插件清单 | 保留官方管理工具，本地只提供筛选与摘要 | 用 Native 与 PTC 分别验证只读查询、检查失败和卸载后的行为，安装操作使用内存夹具 |
| 每日更新守卫 | 任务、调度、PowerShell 包装行为 | Native 和 PTC 工具调用、PowerShell 预检、卸载恢复 |
| 可靠性 | 独立 pin 套件及目标 SDK 子集 | Electron 用 ASAR SDK 重跑子包全套 |
| 主进度 | 首帧不预读、取消、真实流组装、历史回放、官方展示归属 | Electron 包资源与 Host 套件 |
| [GenUI 选择回复](dsh-genui-choices/README.md) | 独立与分组回显、附注及混合字段回退、卸载恢复；独立 [genui-submit 任务](patches/genui-submit/README.md)重建补丁，用真实组件发出的合成消息验证回显 | 用安装包里的 UserTextDocument 重放相同断言；跨层联测另跑补丁的 `--desktop` 入口 |
| DevTools | Windows 单测、真实 SDK 编译 Provider 和工具 schema | 原生驱动与既有本地检查 |
| [目标等待](dsh-progress-guard/goal-wait/README.md#统一检查) | 工具参数拒绝、真实投影回放、分叉和 revision 失效、回执路径边界 | 提交涉及此包且找到 Desktop 时，钩子加跑 `--chat-only`，核验 Markdown、折叠与提示去重。完整检查另验 Goal、AgentLoop、持久化、单次恢复与回执竞态 |
| skills 根守卫、magpie | 各自既有单测，保留工作台独立发布检查 | 官方补丁解析器与多路径测试。网关只做本地验证，不发真实生图请求 |

[CI](.github/workflows/check.yml)复用已有安装步骤。[提交前检查](scripts/pre-commit.mjs)按暂存路径选取工作树测试，纯删除也触发，跨包改名按删除和新增处理；部分暂存时测试看到的仍是工作树。`node scripts/pre-commit.mjs --all` 跑全部本地提交检查，含原生 PowerShell 预检，不隐式运行 `--desktop`。主包预设命令以主包目录为工作目录，桌面模式另传 `--resources`。

并行修改时先跑各自的定向测试，写入结束后再集成。同一工作树的便携矩阵、桌面检查和提交前检查要串行运行：桌面检查会临时创建测试包，其他检查可能把它识别成新增输入。检查会把阶段切换和结束时的文件摘要与启动时比对，涵盖 Git 已跟踪及未忽略的普通文件。发现增删或内容变化就停止，按提示核对文件后重跑。两次采样之间改动又恢复的内容无法检测，部分暂存时也不能据此证明提交内容与工作树相同。

临时目录放在仓库外。检查发现 `node-compile-cache` 文件时会指出路径；仅本次运行也可以设 `NODE_DISABLE_COMPILE_CACHE=1` 防止生成。提交钩子会检查暂存的缓存文件，允许删除。压缩和 DevTools 的共享 Inspect 模块还需分别通过分发清单检查；更新方法见[紧凑 Inspect](dsh-compaction-256k/README.md#紧凑-inspect)。

普通 CI 不具备真实 ASAR、Windows 桌面驱动或本机受管脚本。即使桌面检查全部通过，模块导入也不能证明真实 profile 已激活、Client 已加载新版本或页面渲染正确；上线前另按各包说明验收。升级时同步复核矩阵目标、锁定 SDK、对应 SDK 行为与真实桌面结果，不用版本豁免填补缺口。
