# DSH 插件集合

本仓库汇集独立的 DeepSeek Harness 插件。根目录负责索引、Git 和跨包迁移，各包的源码、检查和安装按其自己的 AGENTS.md、README.md 与 package.json 执行。

## 目录

- `dsh-compaction-256k/`：压缩引擎、Inspect、余量 UI、每日更新守卫、来源与读取保障。
- `dsh-progress-guard/`：进度防复读，子目录 `devtools/` 与 `goal-wait/` 是独立 bundle。
- `dsh-gpt-image-playground-magpie/`：生图工作台的 magpie 接入。
- `dsh-failure-status-dot/`：失败完成红点与真实会话验收夹具，先读其 AGENTS.md。
- GenUI 选择回显、分组提交没反应：先看 [dsh-genui-choices](dsh-genui-choices/README.md)。用户气泡只显示所选内容，保留消息原文；先分清未送达和显示问题。
- `dsh-subagent-ui/`：子代理管理工作台，保留上游 MIT 许可证与本地改动。
- `dsh-skills-root-guard/`：拦截对现役 skills 根的直接 write/edit，并把 app.asar 的原生 grep/glob 引导到 Host 源码读取器。

## 操作

先进入目标包读取其规则并运行已有检查；评审阶段按 [CODING_STANDARDS.md](CODING_STANDARDS.md) 把关跨文件与插件边界判断。安装、移除和路径变更使用宿主 `plugin_manager`，根据 application/nextStep 验证；仓库根本身不是 bundle。

- 本地提交前护栏位于 `.githooks/pre-commit`（调用 `scripts/pre-commit.mjs`，启用方式：`git config core.hooksPath .githooks`），按改动目录自动跑 `scripts/check-source.mjs` 与受影响包单测。
- 对真实 DSH `app.asar` 编写离线 `AgentLoop` 端到端夹具时，参考 `dsh-progress-guard/goal-wait/tests/agent-loop.test.js`（所需最小服务：`dsh-llm`、`dsh-llm-retry`、`dsh-tools`、`dsh-tool-executor-native`、`dsh-agent-loop`）；单包兼容预检使用 `D:/Codex/tools/dsh-maint/Invoke-DshEvalCompat.ps1`。

公开 Git 只收源码、测试、文档、锁文件和分发资源。凭据、依赖、profile 和本机运行证据保持在仓库外。子代理工作台的构建入口仍在其包目录执行，产物与源码一起提交。
