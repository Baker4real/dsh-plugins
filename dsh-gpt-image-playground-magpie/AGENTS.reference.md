# 生图工作台 · magpie 部署记录

以下记录对应历次部署。当前版本、安装方式和验收结论以目标设备的现场回读为准。

## 2026-11-09 本机验收（0.2.1）

两个幻灵模型均完成真实出图，离线测试和真实 LevelDB 回读通过。Edge 连接超时，未验证实机 CDP 读取。

## 2026-11-13 办公室初装快照（0.2.1）

- 初装来自 `a55824e` 的 zip 快照（无 Git 检出），跨机脚本基线见 `D:\agents\run-evidence\office-dsh-magpie-image-20261113\` 下的 `step5a-staging.ps1` 与 `step5b-plugins.ps1`。
- 实机路由返回 models 200、跨源 403、非 allowlist 路径 404，两个模型各出一张 1024×1024 PNG，用户导入配置后 LevelDB 回读 6 项均通过。用户当天明确排除 `codex/gpt-image-2`。

## 2026-12-17 办公室升级适配（0.2.4，DSH 0.3.0-rc.4）

- 办公室 `D:\agents\projects\dsh-plugins\dsh-gpt-image-playground-magpie` 已更新为提交 `ca6f9e34044c19410ccee9a42155f048c4ad8868`（`0.2.4`，纯 Host 网关，已移除旧 `client.js` 自动导入）的 14 文件 zip 快照，提交与 zip SHA-256 记录于同机 `D:\agents\projects\dsh-plugins\OFFICE-SNAPSHOT.json`。
- 配套升级办公室 DSH 至 `0.3.0-rc.4` 与生图工作台至 `0.2.13-web-0.10.3`，在办公室 `0.3.0-rc.4` 内置 Node 下 29/29 离线测试与 `dsh-app-boot` 兼容检查全部通过，未发起真实出图。证据与传输账本见 `D:\agents\run-evidence\office-dsh-upgrade-030rc4-20261217\RESULT.md`。
