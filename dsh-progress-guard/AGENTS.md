# dsh-progress-guard

DeepSeek Harness 的本地进度防复读插件；`devtools/` 是独立诊断 bundle，`goal-wait/` 提供持续目标的人工等待与单次恢复。

## 运行与验证

使用宿主现有 Electron 与依赖，保留官方安装包，不另装宿主核心依赖。在本包根目录运行以下检查。

```powershell
& 'D:/Codex/tools/bin/node.exe' scripts/check.mjs
& 'D:/Codex/tools/bin/node.exe' devtools/scripts/check.mjs
```

局部修改先按[小改动指引](docs/plugin-small-change.md)操作。功能和接口见 [README](README.md)，诊断契约、预检与绑定页面验收见[环境工具](docs/environment-tools.md)，历史证据见[实施验证](docs/verification.md)。不启动替代服务器。

## 安装与验收边界

- 提交和推送在上级 `dsh-plugins` 仓库根执行，保留各包独立目录。desktop profile 用本地链接加载源码，安装、启停、移除和路径变更经 `plugin_manager`，按 application/nextStep 判断生效。
- `index.js` 注册 Host，`policy.js` 判定重复，无构建步骤。`tests/` 放行为和边界回归，`scripts/` 放检查，`smoke/` 是用后卸载的 Host 验收包。
- 进度去重查本包 Host 激活和官方 `ui-chat` 实际加载，旧 `client.js` 仅供历史回归。诊断与等待插件分别查各自的 Client。Config schema 的 absent 只说明没有 schema。
- 修改 Client 前核对实时 Slot 契约。`entriesOfSlot` 只返回 keyed 获胜者，用 `slot` 和 `entryKey` 核对。包装器注册会隐藏原条目，不能因此注销重建。启动时序回归在 `tests/client-lifecycle.test.js`。
- 维护目标等待时读 [goal-wait 说明](goal-wait/README.md)，运行 `node goal-wait/scripts/check.mjs`。仅实际安装器联调使用该说明的显式跨包入口。禁止为测试在真实任务上调用 `wait_goal`。
