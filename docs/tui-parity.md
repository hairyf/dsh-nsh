# TUI 非娱乐功能对照

对照 [dsh-tui 源码](../references/dsh-tui/src/) 与 [NSH 终端入口](../client/tui/app.tsx)。下表按可观察行为划分，不把组件同名、菜单里有命令、后端有接口当作全流程已实现。双端范围见[总矩阵](parity-matrix.md)。

## 为什么有时看不到思考

- **模型请求与阅读偏好是两件事。** `/effort` 列出当前路由支持的推理强度，`/thinking` 切换流式预览与全文，`Ctrl+O` 展开或收起已收到的正文。后两者都不会重新请求模型，也不能补出未返回的内容。模型名称、用时、普通输出 token、等待响应均不能证明有可展示的思考。
- **真实数据从哪里来。** [原版适配器](../references/dsh-tui/src/dsh-adapter/backend/translate.ts) 和[原版投影](../references/dsh-tui/src/channel/projection.ts) 以增量及结算后的 `reasoning` 块生成单独的行。本端 [follow](../server/src/service/follow.rs) 订阅 `assistantStream`，重连时还原 `activeAttempt.stream`；[投影器](../server/src/transcript.rs) 合并 `reasoning-delta`，同索引的 `block-end` 替换增量而不是追加。结算优先使用 `assistant/message` 的内容块，缺正文时也检查**本次提交**的 `stream`（包括 `reasoning-chunks`）。失败重试不向下一次回复转交暂存内容。不展示签名或加密字段。
- **怎样显示。** [消息模型](../client/tui/messages/transcript-model.ts) 把思考置于同次回答前；[消息行](../client/tui/messages/transcript-row.tsx) 在预览模式显示最新到达的三行，回答开始后折叠；全文模式在轮次内保留正文，轮次结束后默认折叠。行标题可点击，`Ctrl+O` 可展开历史。仅上报正数 `reasoningTokens` 时只显示单行计数，不生成可展开的空正文。空白、0 和未上报均不生成思考行。用量仍按总输出记账，不再加一次推理 token。
- **边界。** 参考适配器的 [DeepSeek 原生路径](../references/deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts) 和 [pi-ai 路径](../references/deepseek-harness/packages/llm/llm-pi-ai/src/adapter.ts) 默认值不同；仅凭模型名无法判定部署或会话实际采用的强度。没有独立的思考耗时测量，不把整轮耗时贴到思考标题。译文偏好只在已有译文时生效，不会主动调用翻译服务。

## 逐项核对

参考列的目录相对 `references/dsh-tui/src/`；本端列相对 `client/tui/`。**对应**仅指该行描述的行为，**部分**列出仍有差异的具体边界。欢迎页字标及去除娱乐元素是设计选择，不是漏项。

| 区域 | 参考 | 本端实现与差异 |
| --- | --- | --- |
| 启动台与聊天页页头 | [Launchpad](../references/dsh-tui/src/screens/Launchpad.tsx)、`client/components/LogoV2.tsx` | **对应**：[启动台](../client/tui/pages/launchpad.tsx) 使用最多 72 列的居中输入卡，按可用宽度收拢参数和操作，`Tab` 补全，`Shift+Enter` 保留插入点转入多行输入。极简、关闭启动台或 `DSH_TUI_NO_LAUNCHPAD=1` 跳过启动台。[聊天页头](../client/tui/pages/welcome.tsx) 单独排版，提示与 `/tips 更多技巧` 各一行，短窗口先让出边距；不显示鲸鱼、口号或随机欢迎语。 |
| 输入与发送 | [PromptInput](../references/dsh-tui/src/components/PromptInput.tsx)、`client/components/PromptEditor.tsx` | **部分**：[输入框](../client/tui/ui/composer.tsx)、[编辑辅助](../client/tui/prompt/) 支持 `/`、`@`、项目历史、粘贴折叠、图片草稿、Vim 子集、撤回排队项、引导/排队/打断、`Ctrl+Shift+E` 扩展编辑。`Shift+Tab` 在标准权限的 DSH 会话可进入规划，其他权限需显式选择，不循环提权。`!`、`!!` 进入独立本地 shell 会话，不把命令输出自动发给模型。 |
| 消息、工作中和时间轴 | [MessageList](../references/dsh-tui/src/components/MessageList.tsx)、[思考行](../references/dsh-tui/src/components/messages/AssistantThinkingMessage.tsx)、`client/components/TimelineRail.tsx` | **部分**：[聊天列表](../client/tui/pages/chat.tsx)、[工作行](../client/tui/status/working.ts)、[时间轴](../client/tui/ui/timeline-rail.tsx) 区分等待、思考、工具、回复；支持每轮用量、失败和中断提示、跳转。默认最多展示最近 120 个投影行，`Ctrl+E` 展开已加载行；不是从磁盘无限翻页。时间轴至少需要 60 列。 |
| Markdown、工具、后台任务 | [Markdown](../references/dsh-tui/src/components/Markdown.tsx)、`client/components/Chat/JobGroupHeader.tsx` | **部分**：[消息行](../client/tui/messages/transcript-row.tsx) 使用 NSH `TextView`、原生代码块操作、公式选项、工具参数/输出与差异卡。启用分组后，只有同轮连续至少三个且全部已结算的后台任务才折叠。`dsh-ui` 有卡片；`dsh-app` 在终端显示文本，未实现交互式应用预览。历史附件显示名称和类型，非完整媒体浏览器。 |
| 审批、问卷、计划 | [ApprovalPanel](../references/dsh-tui/src/components/approvals/ApprovalPanel.tsx)、`screens/Chat.tsx` | **部分**：[原生审批卡](../client/components/native/interaction-cards.tsx)、[终端问卷](../client/tui/ui/question-card.tsx) 显示真实请求，支持多题、单选/多选、自由输入、秘密字段掩码、计划正文与修改建议。请求回执和已结算记录分离；当前 follow 审批事件不附带完整差异预览。 |
| 状态栏 | [StatusLine](../references/dsh-tui/src/screens/StatusLine.tsx)、`client/components/ContextBarView.tsx` | **部分**：[底栏](../client/tui/ui/status-line.tsx)、[字段与度量](../client/tui/status/) 按宽度和已上报的数据显示模型、强度、上下文、缓存、速度、用量、目标与任务等；极简模式使用固定字段。缺失费用不按零计费。没有原版插件自定义字段插槽。 |
| 分栏与键盘 | [Chat](../references/dsh-tui/src/screens/Chat.tsx)、`client/components/sidePanel/` | **对应**：[分栏](../client/tui/layout/split-side-panel.tsx)、[控制器](../client/tui/side-panel/controller.ts) 在至少 93 列且允许分栏时用 `Ctrl+B` 打开；数字 1–9 依次为目标、信息、任务、旁问、轨迹、子代理、工作区、插件、时间线。`Alt+Z` 缩放，`±` 或拖动分隔线调整宽度；旁问输入优先移动光标。缩放仍受聊天区 64 列、面板 28 列下限约束。 |
| 轨迹与子代理 | [TrajectoryScene](../references/dsh-tui/src/screens/TrajectoryScene.tsx)、[AgentTranscriptScene](../references/dsh-tui/src/screens/AgentTranscriptScene.tsx) | **部分**：[轨迹](../client/tui/side-panel/trace-panel.tsx)、[查询](../client/tui/pages/trajectory-model.ts) 共用侧栏/全屏模型，有波形、热点、按时间/用量/错误定位，支持 `tool:`、`kind:`、`turn:`、`err:`、`>10s`、`tok>1k` 等组合。可从代理列表、单代理、父轮次和后代范围切换；代理摘要与成员关系不等于每个子会话的完整逐条转录。 |
| 会话与工作区 | [SessionSupervisor](../references/dsh-tui/src/screens/SessionSupervisor.tsx) | **部分**：[会话页](../client/tui/pages/sessions.tsx) 84 列起双栏，按工作区分组，支持搜索、`Ctrl+P` 置顶、`Ctrl+R` 改名、`Shift+F10` 操作、分叉和新建。不是原版跨后端标签页、归档和批量迁移管理器。 |
| 分支树与撤回 | [SessionTree](../references/dsh-tui/src/screens/SessionTree.tsx)、`dsh-adapter/sessionTree.ts` | **部分**：[树](../client/tui/pages/session-tree.tsx)、[边界校验](../server/src/service/branch.rs) 100 列起并排预览，按 `#序号`、`T轮次` 筛选。`Ctrl+O` 切过滤、`Ctrl+F` 从会话末尾或已完成的助手回复处分叉、`Ctrl+B` 接续。接续在目标末尾创建新分支，可复制文本草稿、引用，不自动发送。输入 `/rewind` 或在空输入框连按两次 Esc，可在[撤回选择器](../plugins/adapt/dsh-rewind/tui/picker.tsx)中撤回当前会话内的消息、预览并恢复文件，或撤回等待中的插话。 |
| 引导与设置 | [Onboarding](../references/dsh-tui/src/screens/Onboarding.tsx)、[Settings](../references/dsh-tui/src/screens/Settings.tsx) | **部分**：[四步引导](../client/tui/pages/onboarding.tsx) 包含接入、外观、模型、按键，登录由用户发起；[设置](../client/tui/pages/settings.tsx) 可搜索内置中英文字段并持久化。未覆盖所有厂商登录、插件声明的动态设置页和全部通知渠道。 |
| 扩展与管理 | [PluginInstallPane](../references/dsh-tui/src/components/PluginInstallPane.tsx)、`client/components/PluginGrantList.tsx` | **部分**：[管理页](../client/tui/pages/management.tsx)、[来源核验](../client/shared/plugin-inspection.ts) 对安装来源先核对再由用户确认，市场目标校验版本；不自动批准脚本、权限或版本豁免。没有完整的授权清单与独立信任来源。MCP、定时任务、提供商和设备显示内置常用操作，图形端才有部分高级表单和运行历史。 |
| 外部会话 | [ForeignSessionPanes](../references/dsh-tui/src/screens/sessionSupervisor/ForeignSessionPanes.tsx) | **部分**：`/migrate` 调用[导入器](../server/src/migrate.rs)，提供 `claude-code`、`codex`、`omp`、`zcode`、`grok-build` 五个 JSONL 来源。每来源预览最多 64 文件、执行最多 200 文件，只转换识别出的用户/助手文本；不是工具、附件、完整会话运行状态的无损迁移。 |

## 可复验的检查

在仓库根目录用 Bash 执行。`DSH_HOME` 指向独立测试目录；不要指向日常会话目录。原生测试要求已配置仓库使用的 NSH、Rust 和本地开发宿主。

```bash
export DSH_HOME="$(pwd)/.nsh/tui-check"
bun test client/tests/unit/launchpad-model.test.ts client/tests/unit/transcript-model.test.ts client/tests/unit/working.test.ts
bun test client/tests/unit/prompt.test.ts client/tests/unit/prompt-images.test.ts client/tests/unit/status-metrics.test.ts client/tests/unit/status-prompt.test.ts client/tests/unit/question-model.test.ts
bun test client/tests/unit/trajectory-model.test.ts client/tests/unit/session-model.test.ts client/tests/unit/settings-model.test.ts client/tests/unit/plugin-inspection.test.ts
cargo test -p dsh-nsh-server --offline --lib reasoning
nsh test --target tui client/tui/app.test.ts
```

Rust `reasoning` 覆盖历史流、重连后的分块替换、重试隔离与计数；Bun 用例覆盖行顺序、折叠、底栏和布局。`app.test.ts` 主要验证启动与交互，不用它来证明模型返回了推理。实际终端还应分别检查：无推理的回答不显示思考、纯计数行不可展开、正文可由 `Ctrl+O` 展开、历史与实时不重复。这些验证不代表真实模型、远程设备、所有宿主版本或所有终端模拟器均已验收。
