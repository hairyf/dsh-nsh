# TUI 非娱乐功能对照

[上游 dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI) · [本端入口](../client/tui/app.tsx) · [双端矩阵与状态定义](parity-matrix.md)

## 为什么有时看不到思考

`/effort` 查看当前路由支持的推理强度。`/thinking` 切换预览和全文，`Ctrl+O` 展开或折叠已有正文。两项阅读操作都不会重新请求模型。强度取决于路由和会话，译文仅在上游提供时可用。

| 收到的数据 | [思考行](../client/tui/messages/transcript-row.tsx) |
| --- | --- |
| 推理正文 | 排在本次回答前。预览显示最新三行，回答开始后折叠。全文在轮次结束后折叠。点击标题或按 `Ctrl+O` 展开。 |
| 仅正数 `reasoningTokens` | 单行计数，无法展开。推理已计入总输出用量。 |
| 空白、零或缺失 | 隐藏。普通输出 token 和整轮耗时无法推算思考内容与用时。 |

[follow](../server/src/service/follow.rs) 订阅 `assistantStream`，重连恢复 `activeAttempt.stream`。[投影器](../server/src/transcript.rs) 合并 `reasoning-delta`，用同索引 `block-end` 替换增量。结算优先取 `assistant/message`，缺正文时检查本次提交的 `stream` 和 `reasoning-chunks`。重试丢弃旧暂存，签名和加密字段不展示。

## 逐项核对

| 区域 | 状态 | 操作与边界 |
| --- | --- | --- |
| [启动台](../client/tui/pages/launchpad.tsx) | 对应 | 输入卡最多 72 列。`Tab` 补全，`Shift+Enter` 保留插入点转多行。极简模式、关闭启动台或 `DSH_TUI_NO_LAUNCHPAD=1` 可跳过。聊天页头独立显示提示和 `/tips`，短窗收起边距。 |
| [输入](../client/tui/ui/composer.tsx) | 部分 | `/`、`@`、项目历史、粘贴折叠、图片草稿、Vim 子集、撤回排队项、引导、排队和打断。`Ctrl+Shift+E` 扩展编辑。`Shift+Tab` 仅从标准权限进入规划，其他权限需显式选择。`!` 和 `!!` 进入独立本地 shell，输出不会自动发给模型。 |
| [消息与时间轴](../client/tui/pages/chat.tsx) | 部分 | 显示等待、思考、工具、回复、用量、失败和中断。默认最近 120 个投影行，`Ctrl+E` 展开已加载行。时间轴至少 60 列。 |
| [富文本与任务](../client/tui/messages/transcript-row.tsx) | 部分 | Markdown、代码、公式、工具参数与差异卡。开启分组后折叠同轮连续至少三个已结算的后台任务。`dsh-ui` 显示卡片，`dsh-app` 仅文本，历史附件仅名称和类型。 |
| [审批与问卷](../client/tui/ui/question-card.tsx) | 部分 | 多题、单选和多选、自由输入、秘密字段掩码、计划正文和修改建议。区分请求回执与结算记录。审批事件缺少完整差异。 |
| [状态栏](../client/tui/ui/status-line.tsx) | 部分 | 按宽度和上报数据显示模型、强度、上下文、缓存、速度、用量、目标和任务。缺失费用留空。极简模式字段固定，插件无法追加字段。 |
| [分栏](../client/tui/layout/split-side-panel.tsx) | 对应 | 允许分栏且至少 93 列时按 `Ctrl+B`。1–9 依次为目标、信息、任务、旁问、轨迹、子代理、工作区、插件、时间线。`Alt+Z` 缩放，`±` 或拖动分隔线调宽。旁问优先移动光标。聊天区至少 64 列，面板至少 28 列。 |
| [轨迹和子代理](../client/tui/pages/trajectory-model.ts) | 部分 | 侧栏与全屏共用波形和热点。组合 `tool:`、`kind:`、`turn:`、`err:`、`>10s`、`tok>1k` 筛选。可按代理、父轮次和后代查看摘要，子会话转录有限。 |
| [会话](../client/tui/pages/sessions.tsx) | 部分 | 84 列起双栏。按工作区分组，支持搜索、`Ctrl+P` 置顶、`Ctrl+R` 改名、`Shift+F10` 操作、分叉和新建。跨后端标签、归档和批量迁移有限。 |
| [分支与撤回](../client/tui/pages/session-tree.tsx) | 部分 | 100 列起并排预览，`#序号` 或 `T轮次` 筛选。`Ctrl+O` 切过滤，`Ctrl+F` 从会话末尾或已完成回复处分叉。`Ctrl+B` 在目标末尾接续新分支，可复制草稿和引用，需手动发送。`/rewind` 或空输入框双击 Esc 进入[撤回选择器](../plugins/builtin/rewind/tui/picker.tsx)，可撤回消息或等待中的插话、预览和恢复文件。 |
| [引导与设置](../client/tui/pages/settings.tsx) | 部分 | 接入、外观、模型、按键四步，用户发起登录。支持搜索和保存中英文内置设置。厂商登录、插件动态设置和通知渠道有限。 |
| [扩展与管理](../client/tui/pages/management.tsx) | 部分 | 安装前核对来源并确认，市场校验版本。脚本、权限和版本豁免需另行批准。[本机扩展](extensions.md#本机安装)逐设备授权。MCP、定时任务、提供商和设备的部分高级表单与历史仅在图形端提供。 |
| [外部会话](../server/src/migrate.rs) | 部分 | `/migrate` 支持 `claude-code`、`codex`、`omp`、`zcode`、`grok-build` 的 JSONL。每来源最多预览 64 文件、执行 200 文件。仅转换识别出的用户和助手文本。 |

## 可复验的检查

在仓库根目录使用 Bash 和独立测试目录。原生测试需要项目指定的 NSH、Rust 与本地开发宿主。

```bash
export DSH_HOME="$(pwd)/.nsh/tui-check"
bun test ./client/tests/unit/
cargo test -p dsh-nsh-server --offline --lib reasoning
nsh test --target tui client/tui/app.test.ts
```

另在真实终端核对上表三种思考行、`Ctrl+O` 展开和重连去重。记录模型、设备、宿主版本和终端模拟器。
