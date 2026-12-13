# 生图工作台 · magpie 部署记录

以下记录对应 0.2.1 的两次部署。当前版本、安装方式和验收结论以目标设备的现场回读为准。

## 2026-11-09 本机验收

两个幻灵模型均完成真实出图，离线测试和真实 LevelDB 回读通过。Edge 连接超时，未验证实机 CDP 读取。当时没有额外待办功能，仅在上游契约变化、运行异常或 CDP 可用时继续核验。

## 2026-11-13 办公室快照与验收

- 办公室的 `D:\agents\projects\dsh-plugins\dsh-gpt-image-playground-magpie` 来自 a55824e 的 zip 快照，无 Git 检出。提交与 zip 哈希记录在同机的 `D:\agents\projects\dsh-plugins\OFFICE-SNAPSHOT.json`。
- 跨机更新步骤见家里证据目录 `D:\agents\run-evidence\office-dsh-magpie-image-20261113\` 下的 `step5a-staging.ps1` 和 `step5b-plugins.ps1`。
- 实机路由返回 models 200、跨源 403、非 allowlist 路径 404。两个模型各出一张 1024×1024 PNG，用户导入配置后 LevelDB 回读 6 项均通过。用户当天明确排除 `codex/gpt-image-2`。
