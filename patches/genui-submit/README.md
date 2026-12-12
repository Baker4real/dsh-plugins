# GenUI 0.18.0 内联分组提交

[源码补丁](../genui-submit-0.18.0.diff)仅适用于 `@changfenhuang/dsh-genui@0.18.0` 的 npm 源文件。改动只作用于对话正文中的分组 submit，不替换单选快捷按钮、判卷、面板或侧聊。旧版找不到 conversation 时会直接返回。修复版在点击时借用绑定，校验卡片和主视图，调用同一 Session 的 prompt 队列。只有明确接收才显示成功，失败时保留输入且不自动重发。

## 复验

在本目录用 Node 24、pnpm 11.28.5、Git 和 tar 运行：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
```

本机额外运行 `node replay.mjs --desktop`，用已安装的 Electron 和 UserTextDocument 验证同一条消息。设置 `DSH_DESKTOP_EXE`，或沿用 Harness 的 `DSH_NODE_EXECUTABLE`。CI 只跑便携版；提交前钩子跑兼容矩阵，不自动安装第三方依赖。

[重建脚本](replay.mjs)在独立目录核对原包版本及客户端摘要，应用补丁并按名称选择上游客户端配置。未解析的导入会中止构建。安装目录不自动引入 DSH 宿主 peer；它不是桌面 profile。测试用的虚拟会话不会发送真实消息。

[交互回放](verify.cjs)让真实 SubmitNode 提交两组答案，检查队列、回执、拒绝、重试和改选，然后用同一条合成消息验证[气泡规则](../../dsh-genui-choices/README.md)。禁止把真实会话内容写进测试。产物只允许六个源码文件和客户端入口变化，其他文件逐字节对照原包。

## 安装与回滚

经授权后，将输出的 tgz 作为持久安装源保留在构建缓存之外，通过 `plugin_manager` 安装。不要直接链接构建目录：链接与归档的依赖解析不同，可能让其他插件失去 React。安装后在实际 profile 跑 `pnpm peers check`，核对客户端摘要和页面 revision，按管理器提示重启。用获准的测试会话确认只收到一条消息，气泡按组显示，两项都要检查。

回滚时通过管理器恢复原 npm 精确版。升级前先在新版原包重试；本补丁不是 `patchedDependencies`，不能直接套到新版。不要回收 profile 正在引用的归档。
