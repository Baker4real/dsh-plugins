# 本机 npm 插件补丁

补丁只用于文件名标明的精确版本。`pnpm patch` / `patch-commit` 补丁按 `D:/agents/hosts/dsh/maint/Invoke-DshPatchedPluginUpgrade.ps1` 的受管流程迁移。源码差异另按各自的构建说明验证，不直接套用到其他版本。

- [GenUI 0.22.0 内联分组提交](genui-submit/README.md)：基于上游 `0.22.0`，构建 `0.22.0-submit.2`（修补客户端分组提交、React 19 `ref`/`inert` 兼容，并将 `engines.dsh` 与 `@deepseek-ai/dsh-*` peer 扩展至已验 `0.4.1-alpha.1`）。使用本地安装归档，升级前重新验证。

- `dsh-better-sidebar@0.32.1.patch` 仅供历史排查。它在错误边界中读取 `error.message`，遇到空异常会二次报错，已撤下，不随升级重放。未接入该诊断事件的版本不能只凭 `renderErrors` 为空推断界面正常。
