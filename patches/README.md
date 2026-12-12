# 本机 npm 插件补丁

补丁只用于文件名标明的精确版本。`pnpm patch` / `patch-commit` 补丁按 `D:/Codex/tools/dsh-maint/Invoke-DshPatchedPluginUpgrade.ps1` 的受管流程迁移。源码差异另按各自的构建说明验证，不直接套用到其他版本。

- [GenUI 0.18.0 内联分组提交](genui-submit/README.md)：通过卡片所属会话提交，按宿主回执更新按钮。使用本地安装归档，升级前重新验证。

- `dsh-better-sidebar@0.32.1.patch` 仅供历史排查。它在错误边界中读取 `error.message`，遇到空异常会二次报错，已撤下，不随升级重放。未接入该诊断事件的版本不能只凭 `renderErrors` 为空推断界面正常。
