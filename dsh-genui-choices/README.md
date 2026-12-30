# GenUI 选择回复

在对话或会话面板提交独立选择时，聊天气泡显示「我选…」。多题一起提交时，气泡以「我的选择：」开头，每组答案单独一行。同组多选合并在一行。按收到的顺序列出，不推测题号。符合相同格式的历史消息也按此显示。

仅通过 DSH 的 `uiConversation.userText` 规则提供显示文本。原始消息、模型输入和复制原文等读取原始记录的功能保持不变。没有新增模型请求。停用插件即可恢复原文。

匹配 GenUI 0.18.x～0.22.x（已验 0.18.0 / 0.18.2 / 0.19.0 / 0.22.0）的中英文标准回传。分组提交只简化已答数、总数和答案组数相同的纯选择记录。追加说明、混合输入表单、其他动作或未识别的格式原样显示。手动粘贴与标准回传逐字相同的完整消息也会被识别。

## 排查提交与回显

1. **没有新消息**：先对照目标会话的入站记录。独立选择提交的是 `question / selected / mode`；多题共用按钮发送 `type: submit` 和 `answers`。已选数只表示本地填写进度。使用明确的会话 ID 检查按钮的 `:enabled`、可见性与命中状态；切换会话后等选择恢复再判断。不要代用户点击。
2. **按钮可点却没收到**：原版 0.18.x / 0.19.x 从 `SubmitNode` 或 `ChoicesNode` 追到 `sendActionForBlock` 和 `sendInlineGenuiAction`。使用[分组提交补丁](../patches/genui-submit/README.md)的内联表单则核对 `createInlineSubmit` 的会话绑定和发送回执。只记录状态，不记录回答正文。
3. **有消息却显示协议文本**：核对已安装 GenUI 的 `src/client/i18n` 模板与 [匹配规则](client.js)。用 `Config.listConfigs` 按包名取实际目录。宿主的用户文本接口在 `@deepseek-ai/dsh-client-ui-conversation` 的 `src/client/contract/user-text.ts` 和 `src/client/user-text/UserText.tsx`，通过 `SourceNav` 查看。Inspect 未列出 `uiConversation` 时直接核对源码，不必接管整个聊天行。

## 验证

1.1.7 支持 DSH `0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-rc.1` 和 `0.4.1-alpha.1`。在本目录运行 `node tests/choices.mjs --portable` 检查显示规则。运行 `node tests/choices.mjs --desktop` 使用桌面安装包中的 `UserTextDocument` 检查原文与显示文本，指定 `DSH_DESKTOP_EXE` 或沿用 Harness 的 `DSH_NODE_EXECUTABLE`。用例不连接模型，也不读取会话。升级 DSH 或 GenUI 时须复核回传模板及用户文本接口。

通过插件管理器安装本目录。若回执为 `restart-required`，按提示完整重启；模块加载成功不代表实点验收。用测试会话分别提交独立选择和两题合并选择，确认各收到一条消息、气泡可读，引用原文并追加说明时全文仍在。
