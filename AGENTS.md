# DSH 插件集合

仓库根负责索引、Git 和跨包迁移，不作为 bundle 安装。进入目标包，按包内 `AGENTS.md`、`README.md` 和 `package.json` 修改源码、按需构建并运行已有检查。

## 本地插件控件（强制）

新建、修改或评审任何本地插件时，逐项核对当前 DSH 版本的官方控件、渲染器和插槽。凡能由官方控件替代的内部实现，必须直接复用官方控件。只允许自行实现官方无法覆盖的部分，复合控件也要逐层检查。

先按[控件定位流程](dsh-progress-guard/docs/plugin-small-change.md#按需发现)核对运行版本、插槽和 `@deepseek-ai/dsh-client-ui-primitives` 的实际 Client 导出。能直接复用的控件不得复制源码、仿制样式或另写一套。交付时列明复用项及每处本地实现的能力缺口和依据。宿主升级时复查导出与交互，已有可用官方替代的就迁移。

## 目录

- `dsh-compaction-256k/`：压缩引擎、Inspect、余量 UI、每日更新守卫、来源与读取保障。
- `dsh-progress-guard/`：进度防复读，子目录 `devtools/` 与 `goal-wait/` 是独立 bundle。
- `dsh-gpt-image-playground-magpie/`：生图工作台的 magpie 接入。
- `dsh-failure-status-dot/`：仅供旧版回滚。当前桌面由官方 `ui-session-status` 和 `ui-workspace` 显示失败红点。
- GenUI 选择回显、分组提交没反应：先看 [dsh-genui-choices](dsh-genui-choices/README.md)。用户气泡只显示所选内容，保留消息原文；先分清未送达和显示问题。
- `dsh-subagent-ui/`：子代理管理工作台，保留上游 MIT 许可证与本地改动。
- `dsh-skills-root-guard/`：检查 skills 根的 write、edit、apply_patch 和移动路径，引导 ASAR 源码检索。

## 操作

跨文件和插件边界评审见 [CODING_STANDARDS.md](CODING_STANDARDS.md)。安装、移除和路径变更按包内说明使用宿主 `plugin_manager`，根据 application/nextStep 验证。

- 本地提交前护栏位于 `.githooks/pre-commit`（调用 `scripts/pre-commit.mjs`，启用方式：`git config core.hooksPath .githooks`），按改动目录自动跑 `scripts/check-source.mjs` 与受影响包单测。
- 宿主升级先看 [桌面兼容矩阵](DESKTOP_COMPATIBILITY.md)。等各包改动冻结后串行跑整仓与 Desktop 检查。编写离线 `AgentLoop` 夹具时复用 [宿主服务装配](dsh-progress-guard/goal-wait/tests/host.js)。单包版本预检使用 `D:/Codex/tools/dsh-maint/Invoke-DshEvalCompat.ps1`。

公开 Git 只收源码、测试、文档、锁文件和分发资源。凭据、依赖、profile 和本机运行证据留在仓库外。子代理工作台的构建产物与源码一起提交。
