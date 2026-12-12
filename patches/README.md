# 本机 npm 插件补丁

本目录保存通过 `pnpm patch` / `patch-commit` 生成、并在干净临时目录完成安装验证的本地补丁。补丁只用于其文件名标明的精确版本；升级前按 `D:/Codex/tools/dsh-maint/Invoke-DshPatchedPluginUpgrade.ps1` 的受管流程迁移，不直接套用到其他版本。

- `dsh-better-sidebar@0.32.1.patch` 仅供历史排查。它在错误边界中读取 `error.message`，遇到空异常会二次报错，已撤下，不随升级重放。未接入该诊断事件的版本不能只凭 `renderErrors` 为空推断界面正常。
