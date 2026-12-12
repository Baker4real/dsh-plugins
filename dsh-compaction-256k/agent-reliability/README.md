# 来源与读取保障

此 Host bundle 包装已挂载工具并使用官方 `llm/stream` 扩展点。它不改写 DSH、GenUI 或 Magpie 的发行文件，也不改写用户的 profile 配置文件。1.0.8 沿用 1.0.7 的宿主基线 DSH 0.2.2-rc.3–rc.5 和搜索批次限制；显式 Git 查询复用公开导出的搜索执行 API。

## 能力与范围

- 引用：仅承认本会话受控网页工具写入 metadata 的来源记录。编码引用标记 `\uE200cite…\uE201` 在发送到界面和会话日志前校验；合法 ID 转为真实 URL 链接，未知 ID 替换为明确的未验证提示，并每轮至多请求一次解释重写。代码围栏中的示例保留；GenUI 围栏仍做检查。推理、工具参数、usage 和提供商 replay state 原样通过。此检查证明来源 ID 的来历，不证明网页事实本身。
- 搜索：`web_search` 的 `queries` 每次接受 1–4 条字符串，每条须含非空白字符，去除首尾空白前最多 2000 个字符（按 JavaScript `length` 计）。校验后去除首尾空白并去重，按首次出现顺序逐条查询，`searches` 为每条不同的查询单独返回一组结果。工具执行器调用已存在的 `mcp__magpie__call_tool` → `exa__web_search_exa`，复用现有连接、授权和凭据。它不选择新外部端点、不读取凭据、不修改原 DeepSeek 搜索配置。查询成功后才标记 ready；协议、鉴权、限流、超时和缺少连接分别报告，不自动换服务重试。
- 网页：`web_fetch` 保留原始安全 HTML 转换，提供有界正文、标题目录、唯一章节选择和明确的分页位置。原始结果保留在结构化值里，模型收到的是短投影。
- 技能正文：首次 `skill(name=...)` 保留原生加载结果；只有相同名称、正文 SHA-256 与资源提示都一致的完整内容仍在当前有效上下文中，重复调用才返回简短回执。正文逐字比较，换行或源码内容变化会重新返回全文。`skill_reload(name=...)` 始终请求当前全文，包括 GenUI；它复用原生 skill 的参数和模型调用权限。原生 skill 定义对象保持同一身份，宿主技能目录的 identity 可见性判断不变。
- GenUI：`skill(name=genui)` 首次返回完整上游说明和资源，遵循与其他技能相同的去重规则。`genui_reference(section=...)` 仅供主动查阅章节；`all` 返回原文，`core` 是可选的本地摘要，不能替代上游原文或作为完整加载证据。
- Git 文件发现：保留原生 `glob` definition 和默认排除。仅 pattern 含字面 `.git` 段，或 path 位于字面 `.git` 段下，且原查询成功为空时，才通过公开 `buildGlobCommand` / `runRipgrep` 补扫；只移除 `.git` 的两条排除，其他 VCS 排除继续生效。两次扫描共享原工具 timeout 和 caller abort，补扫结束后才恢复 signal；补扫使用 rc.3 默认 raw 输出上限 20,000,000 字节、stderr 64 KiB 和 3 秒 terminate grace，原生行数上限、排序、metadata 和 spill 继续由原工具承担。普通查询不补扫。自定义原工具的 raw/terminate 配置不会传入补扫，需另行核对这些非默认部署。
- Git 清单范围：每次显式 `.git` 查询均给模型补充范围提示；空结果显示在工具正文，非空结果通过 `additionalContexts` 保留提示，避免干扰原生 spill。仓库可能使用 worktree 的 `.git` 文件；跨项目 GitHub 清单须逐候选运行 `git remote -v`，核对全部 fetch remote，不能由 config 搜索结果判断仓库不存在或只统计账号自有仓库。
- GenUI 验证：`validate_dsh_ui` 由原版插件处理。本扩展不修改 `next`、警告或 JSON，即使有 `policy_truncated` 警告也保留原版决定。
- 提问：`ask_user_question` 经官方 `tools.guard()` 在分发前执行严格 schema 校验。顶层、问题和选项都拒绝未知键；问题 ID/正文和选项 label 不可为空，ID 不可重复。合法的自由文本提问不受影响，诊断包含字段路径、错误码和不含用户文本的修复提示，并附最小自由文本输入示例。
- 截断 SSE 重试归类：经官方 `llm/stream` 扩展点检查 `finish` 错误块；当且仅当错误码为 `PI_AI_ERROR`、非 `4xx` 状态、未取消且原文精确匹配 OpenAI SDK 流解析报错 `Error reading response: malformed server-sent event JSON.`（或 `newline-delimited JSON.`）时，将 `failure.code` 重分类为 `TRANSPORT` 并保留原始错误文案，交由宿主 `@deepseek-ai/dsh-llm-retry` 按 provider 自有 `retryPolicy` 执行有界退避重试。其他 `PI_AI_ERROR`、4xx、已取消或非匹配错误保持原样。

## 技能加载的上下文边界

去重直接读取正式 `Session.surface` 和 `deriveEventMessage()` 的当前投影，没有插件内存中的“已加载”列表。原生技能调用成功后提交的完整工具结果，以及用户或 Harness 注入的完整 `<skill_content>` 块，均可成为证据。工具结果还须通过 `sourceEventSeqs` 关联到 `skill`、`skill_reload` 或读取 `all` 的 `genui_reference` 调用。失败和取消结果、普通文件/网页工具中的示例、未知封装、代码围栏引用、缺失资源提示或分段正文均不生成已加载回执。

fork、resume 和重放只依赖各自实际保留的 Session 消息；压缩替换或消息投影裁掉全文后，下次读取恢复全文。旧回执和摘要里的“曾加载”文字不算正文证据。并发执行按宿主提交顺序判定：前一次全文尚未提交时，允许重复返回全文；不会用未提交的成功假设省略内容。仅独立、完整且与当前原生 renderer 一致的文本块受支持，未知情况保留原结果。

## 注册与状态

1.0.8 仍只安装一个 `@local/dsh-agent-reliability`。`index.js` 先等待来源投影就绪，再注册提问守卫，接管现有与新建 Agent，最后依次注册 `tools/execute`、`tools/post-execute`、`llm/stream` 和只读的 `AgentReliability.status`。不需要新增配置或迁移会话。

- `reading-tools.js` 按可用性依次注册 `web_fetch`、`web_search`、`skill_reload`、`genui_reference`，维护本次插件加载以来的 `search` 健康状态。原生技能和验证器保持不变。
- `tool-guards.js` 维护提问拒绝计数、原生 `glob` 定义和工具流水线。工具被替换后不再对新定义执行 Git 补扫。
- `stream-guards.js` 沿用 `agentReliabilitySources` 投影版本 1，维护流式统计和每轮引用修复去重。搜索健康与各项 `metrics` 属于当前插件实例；指定 `sessionId` 只筛选包装清单、工具守卫状态和来源数。
- `agent-scopes.js` 只负责 Agent 去重、包装清单和清理。Agent 先退出或插件先卸载均会逆序撤销该 Agent 的注册。初始挂载中途失败时，连同此前成功挂载的 Agent 一起回滚。

## 使用与验证

本目录使用 `pnpm run check`，通过 DSH bundled Node 运行 bundled pnpm。安装前运行所有本目录测试；通过官方 `plugin_manager` 以本目录作为 `install_bundle` 的 target 安装。完整测试包含流式引用分片、来源伪造边界、失败与取消、网页分段、GenUI 原文保留以及注册/清理生命周期。技能加载回归经真实 `ToolExecutionPipeline` 和 `SessionStore` 执行，覆盖正文重复、注入、内容变化、重载、会话隔离、fork/resume、压缩替换、消息投影、并发和 waterfall 合作。

安装后用 Cordis Inspect 的 `AgentReliability.status` 核对实际加载版本 `1.0.8`、`globExplicitGit` / `truncatedSseRetryGuard`、`metrics.reclassifiedSseErrors` 和挂载工具。`genuiValidationGuard` 与会话级 `toolGuards.validate_dsh_ui` 均应为 `false`，表示本扩展不干预原生校验器。磁盘 linked 文件更新不等于运行模块已采用。它只读，不探测网络也不暴露凭据。输入 `sessionId` 可检查目标会话。搜索状态是上一次真实请求的结果，不是永久可用性保证。提问守卫的 `smoke-question/` 是临时安装、验收后卸载的真实工具管线回归：畸形键和重复 ID 必须执行前拒绝；合法输入应到达原生工具，测试不伪造用户回答。

实时验收应包含：一次官方站点搜索、对同一网页的目录和章节读取、GenUI 核心与高级分段读取，以及真实 Host 流水线上的引用负控。技能去重在现有与新 Agent 分别确认原生目录可见、首次完整/重复短回执/显式重载，之后验收一次用户技能注入、改正文再读、fork/resume 和压缩后重读；回执只应在全文仍保留的上下文出现。`skill_reload` 的新增 schema 会增加首次请求的工具说明开销，部署时以同预设、模型和消息比较首次请求 token 用量，再比较重复技能结果的节省。现有 Agent 与新 Agent 均应确认工具包装；仅安装成功不代表完成。

## 更新与回滚

这是独立本地扩展。完整上游工具可通过卸载此 bundle 恢复。升级已安装的 linked bundle 前先跑检查，按 plugin_manager 返回的 nextStep 完成移除、安装和必要的宿主重启，再重新验证。保留其它插件与用户配置。

图标是本目录原创 SVG。用户可见标题和说明随 bundle 一起提供中英文 locale。没有新建服务、自启动或计划任务。
