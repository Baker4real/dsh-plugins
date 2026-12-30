# Harness 开发诊断

1.4.8 适配 Desktop 0.4.1-alpha.1。在 `dsh_inspect` 中用 `action: "query"` 指定平台、提供方、方法和输入。以下查询均为只读。

| 平台 | 调用 | 用途 |
| --- | --- | --- |
| Host | `Runtime.getVersion` | 由官方提供，返回正在运行的 DSH 版本。 |
| Host | `LocalRuntime.status` | 传 `packageName` 查看插件行的 `enabled`、`fiberPhase`、Config 状态及 Client 模块版本。只读行没有 `patchId`。 |
| Host | `LocalRuntime.checks` | 查看最近一次自动校验。`not-run` 表示本进程尚未执行校验。 |
| Client | `Runtime.status` | 传 `packageName` 查看页面实际加载的模块和插槽注册。 |
| Host | `SourceNav.resolve` | 传 `packageName` 核实安装包中的导出路径。 |
| Host | `Deployment.preflight` | 传 `packageName`、`sourceDirectory` 和 `summary: true`，检查安装链接、入口文件和已加载模块的替换规划。 |

原 Host `Runtime.status`、`Runtime.checks` 调用方需改用 `LocalRuntime`。Client 调用保持原名。

进度插件仅在 Host 过滤重复进度。交付检查核对它的启用和运行状态、官方聊天模块的注册与版本，以及当前会话的渲染错误。命令行检查命中缓存时仍会重新核对这些运行状态。

`write`、`edit` 和 `apply_patch` 获准修改本项目源码时触发交付检查。补丁会核对每个文件和移动的两端。独立的 `goal-wait` 包和远端文件操作不计入。安装预检接受进度插件的绝对目录及其 `link:`、`file:` 写法。

预检只读取 HMR 计划。版本、缓存或能力无法确认时返回 `unknown`。实际应用结果以插件管理器的 `application` 和 `nextStep` 为准。页面验收使用 `dsh_page` 的 `inspect` 操作，传当前页面地址、`active: true` 和 `packageName`，核对 `verification.moduleLoaded` 与 `verification.passed`。点击、刷新另需目标页面的完整身份和操作授权。

在源码目录运行 `node scripts/check.mjs`，可检查单测、Desktop 实装 Host 注册、只读预检、模拟页面通信和 Windows 原生驱动。真实页面和当前 profile 的激活状态需独立确认。
