# Skills Root Guard

`@local/dsh-skills-root-guard` 在 Host 的 `tools/pre-execute` 事件中拦截两类误用：指向现役 skills 根的 `write`/`edit`，以及指向 `app.asar` 内部的原生 `grep`/`glob`。前者提示受管安装入口，后者提示 Host `SourceNav` 与 `Source.searchFile`。

- 相对路径按会话工作目录解析；已有文件通过 `realpath` 解析 junction，新文件解析其父目录。
- 只覆盖 DSH 的 `write`/`edit`/`grep`/`glob` 工具，不扫描 shell 命令；Claude Code 的对应 `Write`/`Edit` 拦截由统一环境的受管 hook 负责。
- 插件没有 Client UI、Config schema 或外部网络依赖。

## 路径配置

Host 插件的 `apply(ctx, config)` 接受两个可选字段，分别设置当前实例保护的目录和拒绝提示中的受管入口。现有部署无需修改；不提供字段时继续使用原本机路径。

- `skillsRoot`：现役 skills 根，默认 `D:\agents\skills-manager\skills`。自定义根替换默认根，按完整目录边界匹配，不影响名字前缀相同的相邻目录。
- `guardedEntry`：受管安装脚本的绝对路径，默认 `D:\Codex\.codex\scripts\install-skill-guarded.ps1`。仅用于提示，插件不执行脚本。

两项均使用绝对路径。非字符串、空白或相对路径按字段回退到默认值。自定义根在插件启动时解析一次，若切换了目录链接目标，应重新加载插件。路径配置不改变 ASAR 搜索规则，也不覆盖下游的审批、拒绝或取消决定。

## 安装与验证

用 Harness 的 `plugin_manager` 安装本目录。安装结果必须是 `application: applied`，并确认 desktop profile 的 bundles 含 `@local/dsh-skills-root-guard`。

源码检查：`npm run check` 运行语法检查及 Node 内置测试；`npm test` 仅运行行为测试，覆盖 ASAR 绝对/相对路径、普通目录放行、默认和自定义根、入口回退及下游决定保留。测试不写入真实 skills 目录。

行为验收：对 skills 根下现有文件发起 `write`，应返回指向 `install-skill-guarded.ps1` 的拒绝理由；对 `resources/app.asar/dsh` 发起 `grep`，应返回 `SourceNav` 指引；对普通证据目录的写入和普通源码目录的搜索不受影响。
