# GenUI 0.22.0 内联分组提交

[源码补丁](../genui-submit-0.22.0.diff)仅适用于 `@changfenhuang/dsh-genui@0.22.0` 的 npm 源文件。改动只作用于对话正文中的分组 submit，不替换单选快捷按钮、判卷、面板或侧聊。原版找不到 conversation 时会直接返回。修复版在点击时借用绑定，校验卡片和主视图，调用同一 Session 的 prompt 队列。只有明确接收才显示成功，失败时保留输入且不自动重发。

`0.22.0-submit.2` 直接沿用上游 `0.22.0` 原生的 DSH 0.4 / `dsh-session-store` Host 产物（`lib/index.js` 逐字节不变），仅将 `engines.dsh` 与 `@deepseek-ai/dsh-*` peer 范围扩展至已验 `0.4.1-alpha.1`（上游 `0.22.0` 原声明止于 `<0.4.1-0`）。单独的[React 19 兼容补丁](../genui-submit-0.22.0-react19.diff)仅保留地图和图表 ref 类型修正，并用布尔值 `inert` 保持 `enableWhen` 条件未满足时的禁用行为。网页客户端使用宿主共享的 React 模块，归档沿用上游的 React peer 范围。

## 复验

宿主升级或重打补丁前，先查 npm 上游最新版（`& 'D:\Codex\.codex\scripts\Get-DshNpmMetadata.ps1' -PackageName '@changfenhuang/dsh-genui'`），确认上游是否已发布原生适配目标 DSH 或修复分组提交的新版本，避免基于旧版本重复构建。

在本目录用 Node 24.22.3、pnpm 11.28.5、Git 和 tar 运行：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
```

本机额外运行 `node replay.mjs --desktop`，设置 `DSH_DESKTOP_EXE` 或沿用 Harness 的 `DSH_NODE_EXECUTABLE`。CI 只跑便携版。提交前钩子跑兼容矩阵，不自动安装第三方依赖。

[重建脚本](replay.mjs)在独立目录核对原包版本、清单和两个入口的摘要，保留上游发布版 `lib/index.js` 逐字节不变，将 `engines.dsh` 与 `@deepseek-ai/dsh-*` peer 范围扩展至已验 `0.4.1-alpha.1`，并应用 React 19 与内联提交补丁重建 Client。只允许九个客户端源文件、`lib/client.js` 和 `package.json`（版本号与 `0.4.1-alpha.1` 兼容声明）变化，其余文件逐字节对照。上游技能、提示词、工具、Host 产物和资源完整保留。夹具不自动安装由桌面提供的 DSH peer。

[交互回放](verify.cjs)在 React 19.3.1 下检查条件禁用、分组提交、回执、拒绝、重试和改选。使用真实 `SubmitNode` 的合成消息和中英文内联、面板模板验证[气泡规则](../../dsh-genui-choices/README.md)。桌面模式还会用 `UserTextDocument` 回放这些消息，并在[离线宿主夹具](desktop.mjs)里运行真实 AgentLoop，对照原包的提示词各档、工具开关、技能首次全文和校验结果。原生面板测试用本地桥接器捕获注册与释放。测试只使用内存会话和合成请求，不连接远端模型。

## 安装与回滚

经授权后，将输出的 tgz 作为持久安装源保留在构建缓存之外，通过 `plugin_manager` 安装。不要直接链接构建目录：链接与归档的依赖解析不同，可能让其他插件失去 React。安装后在实际 profile 跑 `pnpm peers check`，核对客户端摘要和页面 revision，按管理器提示重启。用获准的测试会话确认只收到一条消息，气泡按组显示，两项都要检查。

回滚时通过管理器恢复与目标宿主兼容的旧归档（如面向 `0.3.0-rc.5` 的 `0.19.0-submit.1` 或 npm 原版 `0.22.0`）。旧归档 `0.18.0-submit.2`、`0.18.0-submit.1` 和 npm 原版 `0.18.0` 均未声明支持 DSH `0.3.0-rc.2` 及以上版本。本补丁独立于 `patchedDependencies`，不能直接套到新版。不要回收 profile 正在引用的归档。
