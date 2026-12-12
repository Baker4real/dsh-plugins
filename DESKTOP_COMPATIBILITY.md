---
type: reference
title: Desktop 现役宿主兼容矩阵与契约回归
tags: [deepseek-harness, desktop, compatibility, ci]
intent: 核对自有插件的 DSH 版本、CI 覆盖和本机 Electron 门禁，区分 SDK 回归与真实宿主验收。
---

# Desktop 兼容矩阵

[矩阵定义](scripts/compat-matrix.mjs)维护目标 DSH 版本和自有 bundle 的目录、包名与 Client 边界。新增包时同步登记；[覆盖测试](scripts/compat-matrix.test.mjs)将矩阵与 Git 可见的 bundle 清单比对，包括未跟踪的新包。只有明确列出的夹具和独立运行 CI 的上游子代理工作台不参与比对。

## 检查入口

从 Git 工作树根用 Node 24 运行。命令不安装依赖；压缩主包和可靠性子包分别使用各自锁文件安装的开发依赖。三个入口独立运行，任一失败都应保留失败结果。

```sh
node scripts/check-compat.mjs
node scripts/check-compat.mjs --reliability-pins
node scripts/check-compat.mjs --desktop
```

1. **便携矩阵**只需压缩主包的开发依赖。使用实际 `dsh-app-boot` 解析各包补丁并求值，不传豁免；另独立检查 DSH peers，避免 `engines.dsh` 优先级遮住过期声明。未声明 DSH 范围只代表没有这项限制。补丁插入项、主入口与 Client 入口须存在且在 `files` 内。行为测试的 [SDK 加载器](scripts/compat-sdk.mjs)从主包和 `dsh-tools` 的 peer 中解析同一套目标版本，既不创建根依赖，也不改插件解析规则。
2. **可靠性 pin 核对**在可靠性子包安装后执行，逐个比对声明和实际解析的 DSH 包。当前子包独立套件使用 rc.3，主包 SDK 为 rc.5。便携矩阵只用 rc.5 重放其中的提问守卫和搜索参数测试；涉及 `dsh-tool-fs-search` 的完整 rc.5 回归由第三个入口执行。rc.3 套件通过不等于 rc.5 全量验证。
3. **本机 Desktop**需要 Windows 上已安装的 Electron、对应资源目录和项目既有本机检查前提。设置 `DSH_DESKTOP_EXE` 指向实际 `DeepSeek Harness.exe`；Harness 内可沿用 `DSH_NODE_EXECUTABLE`。默认读取同级 `resources`，也可通过 `DSH_DESKTOP_RESOURCES` 明确指定匹配目录。先用既有 Electron 加载器核对 ASAR 中 CLI、SDK 与 Client 注入包版本，并导入各包 Host 入口；再检查用户文本解析、上游预设、ASAR 可靠性全套、主进度、DevTools 和目标等待。缺宿主或版本不符直接失败。目标等待的默认安装还需本机受管 Chat 补丁，其他路径的 Chat 检查范围以其[报告](dsh-progress-guard/goal-wait/README.md#统一检查)为准。

## 行为覆盖

| 自有 bundle | 普通 CI | 本机补充 |
| --- | --- | --- |
| 压缩引擎、余量表 | 主包测试含四预设、预算和投影；`node scripts/preset-sync.mjs check` 离线核对生成结果 | 对照桌面预设源，使用 ASAR 的引擎和投影模块重跑测试；安装预检仍按[主包说明](dsh-compaction-256k/README.md)执行 |
| 每日更新守卫 | 任务、调度、PowerShell 包装行为 | 原生受检 PowerShell 预检随本地子包全套执行 |
| 可靠性 | 独立 pin 套件及目标 SDK 子集 | Electron 用 ASAR SDK 重跑子包全套 |
| 主进度 | 首帧不预读、取消、真实流组装、历史回放、Client 生命周期 | Electron 包资源与 Host 套件 |
| [GenUI 选择回复](dsh-genui-choices/README.md) | 独立与分组回显、附注及混合字段回退、卸载恢复；独立 [genui-submit 任务](patches/genui-submit/README.md)重建补丁，用真实组件发出的合成消息验证回显 | 用安装包里的 UserTextDocument 重放相同断言；跨层联测另跑补丁的 `--desktop` 入口 |
| DevTools | Windows 单测、真实 SDK 编译 Provider 和工具 schema | 原生驱动与既有本地检查 |
| 目标等待 | 工具参数拒绝、真实投影回放、分叉和 revision 失效、回执路径边界 | Goal、AgentLoop、持久化、单次恢复与回执竞态 |
| skills 根守卫、失败红点、magpie | 各自既有单测或构建检查，保留工作台独立发布检查 | ASAR 入口可导入；不发真实生图请求 |

[CI](.github/workflows/check.yml)复用已有安装步骤。[提交前检查](scripts/pre-commit.mjs)按暂存路径选取工作树测试，纯删除也触发，跨包改名按删除和新增处理；部分暂存时测试看到的仍是工作树。`node scripts/pre-commit.mjs --all` 跑全部本地提交检查，含原生 PowerShell 预检，不隐式运行 `--desktop`。主包预设命令以主包目录为工作目录，桌面模式另传 `--resources`。

并行修改时先跑各自的定向测试，写入结束后再集成。同一工作树的便携矩阵、桌面检查和提交前检查要串行运行：桌面检查会临时创建测试包，其他检查可能把它识别成新增输入。检查会把阶段切换和结束时的文件摘要与启动时比对，涵盖 Git 已跟踪及未忽略的普通文件。发现增删或内容变化就停止，按提示核对文件后重跑。两次采样之间改动又恢复的内容无法检测，部分暂存时也不能据此证明提交内容与工作树相同。

临时目录放在仓库外。检查发现 `node-compile-cache` 文件时会指出路径；仅本次运行也可以设 `NODE_DISABLE_COMPILE_CACHE=1` 防止生成。提交钩子会检查暂存的缓存文件，允许删除。压缩和 DevTools 的共享 Inspect 模块还需分别通过分发清单检查；更新方法见[紧凑 Inspect](dsh-compaction-256k/README.md#紧凑-inspect)。

普通 CI 不具备真实 ASAR、Windows 桌面驱动或本机受管脚本。即使桌面检查全部通过，模块导入也不能证明真实 profile 已激活、Client 已加载新版本或页面渲染正确；上线前另按各包说明验收。升级时同步复核矩阵目标、锁定 SDK、对应 SDK 行为与真实桌面结果，不用版本豁免填补缺口。
