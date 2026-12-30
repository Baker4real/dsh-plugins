# Skills Root Guard

`@local/dsh-skills-root-guard` 适配 DSH `0.4.1-alpha.1`。Host 的 `tools/pre-execute` 在工具执行前检查 `write`、`edit` 和 `apply_patch` 是否涉及现役 skills 根。拒绝时会提示受管安装入口。指向 `app.asar` 内部的原生 `grep`、`glob` 也会被拦截。

- 原生调用和 PTC 的工具子调用都走 Host 管线。补丁使用宿主 `@deepseek-ai/dsh-fs-patch` 的 `parsePatch`，检查新增、修改、删除及移动两端。任一路径命中就拒绝整批。语法错误由官方文件工具报告。
- 文件工具按当前会话工作目录解析相对路径。独立调用沿用文件提供方的默认目录。检查同时覆盖显示路径与实际路径，包括 junction 下尚未创建的多级目录。
- ASAR 里的已知文件可用 `read` 分段读取。仅在对应 Host Provider 已注册时提示 `SourceNav` 或 `Source.searchFile`。没有 `SourceNav` 时，按 `dsh-doc` 的方法用 `DSH_NODE_EXECUTABLE` 和 `ELECTRON_RUN_AS_NODE=1` 列目录或有界检索。
- 守卫不扫描 shell 命令。Claude Code 的 `Write`/`Edit` 由统一环境的受管 hook 负责。
- 插件没有 Client UI、Config schema 或外部网络依赖。

## 路径配置

Host 插件的 `apply(ctx, config)` 接受两个可选字段，分别设置当前实例保护的目录和拒绝提示中的受管入口。现有部署无需修改；不提供字段时继续使用原本机路径。

- `skillsRoot`：现役 skills 根，默认 `D:\agents\skills-manager\skills`。自定义根替换默认根，按完整目录边界匹配，不影响名字前缀相同的相邻目录。
- `guardedEntry`：受管安装脚本的绝对路径，默认 `D:\Codex\.codex\scripts\install-skill-guarded.ps1`。仅用于提示，插件不执行脚本。

两项均使用绝对路径。非字符串、空白或相对路径按字段回退到默认值。自定义根在插件启动时解析一次，若切换了目录链接目标，应重新加载插件。路径配置不改变 ASAR 搜索规则，也不覆盖下游的审批、拒绝或取消决定。

## 安装与验证

用 Harness 的 `plugin_manager` 安装本目录。安装结果必须是 `application: applied`，并确认 desktop profile 的 bundles 含 `@local/dsh-skills-root-guard`。

`npm run check` 运行语法检查及 Node 内置测试。`npm test` 仅运行便携行为测试，覆盖 ASAR 绝对和相对路径、普通目录放行、默认和自定义根、入口回退及下游决定保留。

从仓库根运行 `node scripts/check-compat.mjs --desktop`，通过 Electron 和仓库加载器执行 `tests/apply-patch.integration.js`。夹具在临时目录运行真实文件工具，验证整批拒绝、普通目录放行、目录链接和卸载恢复，不写入现役 skills 目录。
