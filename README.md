---
type: readme
title: DeepSeek Harness 插件集合
tags: [deepseek-harness, cordis, plugins]
intent: 汇集本地维护的 DSH 插件源码，说明各目录、检查与安装入口。
---

# DSH Plugins

本仓库集中维护 DeepSeek Harness 的本地插件。各目录保留独立的 package、Cordis bundle、测试和安装边界；安装具体目录，不把仓库根作为 bundle 安装。

| 目录 | 内容 | 维护入口 |
|---|---|---|
| `dsh-compaction-256k/` | 可配置压缩阈值、Inspect、余量 UI、每日更新守卫、来源与有界读取 | [说明](dsh-compaction-256k/README.md) |
| `dsh-progress-guard/` | 进度防复读、只读诊断工具、目标人工等待 | [说明](dsh-progress-guard/README.md) |
| `dsh-gpt-image-playground-magpie/` | 生图工作台的本地 magpie 网关接入 | [说明](dsh-gpt-image-playground-magpie/README.md) |
| `dsh-subagent-ui/` | 子代理管理浮窗与默认收起、本地界面和验收改进 | [中文说明](dsh-subagent-ui/README.zh.md) |
| `dsh-skills-root-guard/` | 拦截 skills 根直接写入，并把 ASAR 原生搜索引导到 Host 源码读取器 | [说明](dsh-skills-root-guard/README.md) |
| `dsh-failure-status-dot/` | 已退役，0.3.0-rc.1 使用官方失败红点。保留旧版源码与回归夹具 | [说明](dsh-failure-status-dot/README.md) |
| `dsh-genui-choices/` | 聊天气泡显示独立选择和分组答案，保留原始消息 | [回显与排查](dsh-genui-choices/README.md) |

多题提交没反应或需要重建 GenUI 时，见[分组提交补丁](patches/genui-submit/README.md)。[补丁目录](patches/README.md)也保留历史修复，不能据此判断安装状态。

子代理工作台基于 [miuzel/dsh-subagent-ui](https://github.com/miuzel/dsh-subagent-ui)，保留完整上游历史和原始 [MIT 许可证](dsh-subagent-ui/LICENSE)，本地改动随源码一并纳入。其余目录为本地维护的独立插件，许可按各包自身声明。

## 安装

使用 Harness 的 `plugin_manager` 安装各包目录。部分目录下的子 bundle 需要独立安装；所需宿主版本和实际检查命令见对应 README。`@local/*` 包名和 `private: true` 保留其本地安装语义，不表示 GitHub 仓库是私有的，也不发布 npm 包。

插件已启用但未运行时，先用 `plugin_manager.list_bundles` 按包名查兼容性，再分别核对 Host 激活与 Client 实际加载；开关打开只表示选中。链接安装的应用与验收见 [已安装插件的小改动](dsh-progress-guard/docs/plugin-small-change.md)。

## 生图工作台的两个版本

`dsh-gpt-image-playground` 托管 Web 应用，`dsh-gpt-image-playground-magpie` 只提供独立网关。插件清单中的 `version` 只代表适配器，`dsh.upstream.version` 才是内嵌应用。即使使用本地链接，也要分别查询 npm 稳定版与 [工作台正式发布](https://github.com/CookSleep/gpt_image_playground/releases/latest)。

```text
node scripts/workbench-release.mjs plan ACTIVE WEB_LATEST NPM_LATEST
node scripts/workbench-release.mjs stage ACTIVE RAW_ADAPTER SRC VERIFIED_COMMIT NEW_DIR
node scripts/workbench-release.mjs verify DIR [DSH_ORIGIN]
node scripts/workbench-release.mjs fixture DIR DSH_VERSION NEW_DIR
node --test scripts/workbench-release.test.mjs
```

- `plan` 比较传入的稳定版本号，本身不联网。`action` 和 `adapterAction` 必须分别检查；`unchecked` 不是最新。
- `stage` 输入当前安装目录、已核验的原始 npm 解包目录、官方正式标签的干净检出及其构建、已验证的提交和不存在的新目录。用上游锁文件构建、测试，禁止拿已加工的链接包当原包。不认识的适配器先审查其改动再更新指纹。新目录只作为候选，保留旧目录供回滚。
- 用插件管理器切换，保持原启停状态。`verify` 只传目录时检查磁盘；对启用项另传实际本机 DSH 地址，核对设置接口、代理路径、应用主模块与托管资源。再看 Host、Client 和实际页面。资源一致不等于控件可见或真实生图成功。失败时通过管理器恢复原目录或原 npm 精确版本并复验，不改用户数据。

- 若直接访问 `/settings` 返回 HTTP 401，保留未通过的结果。用 `fixture` 从已校验的 `DIR` 生成一次性验收包，版本取官方 `Runtime.getVersion`，目标用新的 D 盘临时目录。用 `plugin_manager` 安装后，在已连接的桌面调用 Client `WorkbenchAssets.verify`，输入 `{}`。`ok`、`route` 均为真，`verified` 和 `total` 都等于磁盘 `verify.files`，并且 `mismatches`、`httpErrors` 为零才通过。无论结果如何，都要移除本次临时包并复核。保留现役归档和发布目录。

## 宿主升级检查

自有插件共用[桌面兼容矩阵](DESKTOP_COMPATIBILITY.md)。从仓库根运行 `node scripts/check-compat.mjs` 做便携回归，安装桌面版后加 `--desktop` 核对实际 ASAR 和全部官方预设。完整本地提交前检查为 `node scripts/pre-commit.mjs --all`，不包含 `--desktop`。两套检查完成后还要核对插件管理器回执和新会话行为。

在运行中的 DSH Shell 使用 `scripts/Invoke-DshSkillPointerCheck.ps1 -SkillFile <宿主 override 的 SKILL.md>` 检查实际安装的文档和模板入口。该检查使用安装自带的 Electron 读取 ASAR，从现行 dsh-doc 的表提取必需入口，断链或版本不一致会以非零退出。`dsh-progress-guard/devtools/scripts/check.mjs` 在发现现役宿主 override 时也执行同一检查。报告与临时测试数据放在仓库外。

## 开发

保留各包现有依赖、宿主 peer 约束和独立检查。源码、测试和可分发资源纳入 Git；依赖目录、凭据、profile、日志与运行证据留在本机。不要把本机运行凭证或客户端认证信息提交到仓库。

宿主兼容范围按各 bundle 清单中的 `engines.dsh` 或 DSH peer 约束判断；验证方法见各包 README。涉及宿主的检查在对应 Harness 环境运行，纯 Node 检查不需要安装宿主依赖。

链接安装的 bundle 须在 `peerDependencies` 声明运行时导入的宿主包，包括随宿主提供的第三方包（如 Zod）。CI 用 [check-source.mjs](scripts/check-source.mjs) 检查 Host 导入与声明；Client 依赖由渲染进程的模块加载器提供。
