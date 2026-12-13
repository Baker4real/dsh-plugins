# 子代理管理工作台

`dsh-subagent-workspace-ui` 是 DSH Web Client 插件。源码在 `src/client/`；`lib/client.js` 是生成物，必须构建，不能直接编辑。Host 入口 `lib/index.js` 可直接修改。

## 已安装插件的小改动

1. 先检查目标文件的 diff，保留已有改动。默认状态、文字等小改动直接查源码与既有测试，更换扩展点或调用契约时再精确 Inspect。
2. 运行 `pnpm run check`（含构建和类型检查）及相关测试。界面默认状态至少跑 `node test/render.test.mjs`。其他门禁见 `package.json` 和 `.github/workflows/check.yml`。
3. 只读预检后再决定是否重装。`file:`/`link:` 无法证明运行时用链接还是副本。桌面用 `plugin_manager`，按 `application`/`nextStep` 判断。需要重启时保留页面验收待办，不自动终止活跃宿主。
4. Web 用当前 runtime context 的 GUI URL，Desktop 用 `Page.inspect` 返回的地址。先用 `dsh_page` inspect 匹配主会话与完整页面身份，再 reload。核验新文档和实际元素状态，仅 Host 广告与 Client 模块匹配不足以证明源码生效。

工具和预检参数见 [DSH 小改动指引](../dsh-progress-guard/docs/plugin-small-change.md)。缺本地工具时按对应宿主分支验证，列明未验证项，禁止用替代服务器验收当前 GUI。

Windows 用 `load_workspace_dependencies` 返回的 Node 和 pnpm 脚本，只给本次进程补 Node PATH。PowerShell 命令走本机受检入口。

## 持续约束

- 保留 `dsh-sam-` CSS 前缀和 `dsh-subagent-workspace-ui/preferences` 偏好键，用户可见文案及可访问性标签保持一致。
- 模型、类型、用量仅展示宿主只读投影；不要增加模型写入。Prompt 只从受保留的子会话消息读取，并按 message id 匹配，不读不存在的 `SessionSummary.prompt`，不渲染不可信 HTML。
- `main` 是发布线。创建或切换分支、新建 worktree、提交、推送、发布及重启须有本次授权。普通修复不触发发布流程。

## 按需深入

- TypeScript、linker、生成物或长行合并：读 [代码约束](docs/maintenance/code-style.md#code-style-and-conventions)。
- 包资源、icon、locale、bundle patch 或目录定位：读 [目录与资源](docs/maintenance-reference.md#directory-guide)。
- 投影、Prompt、retention、删除、认证、导航、header shadow 或移动浮层：按 [兼容主题索引](docs/maintenance/compatibility.md#known-gotchas) 定点读取，并核对相关测试。
- 检查层级、真实浏览器或原生标题栏验收：读 [验证与测试](docs/maintenance/validation.md#validation)。
- 获准发布后读[发布纪律](docs/maintenance/release.md#release-discipline-default-after-every-release)，提交约定或 dsh-graph 见[工作流补充](docs/maintenance/release.md#workflow-cadence-core-memo)。

版本、目录、GUI 地址和加载状态以当前源码和运行态为准。
