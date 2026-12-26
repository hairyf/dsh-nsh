# 双端功能对照矩阵

图形端参考 [dsh-go](../references/dsh-go/app/lib/ui/)，终端参考 [dsh-tui](../references/dsh-tui/src/)，会话以 [DeepSeek Harness 协议](../references/deepseek-harness/packages/api/session-controller/src/types.ts) 为准。见 [TUI 分项对照、思考行判定与复验步骤](tui-parity.md)。

**对应**指下列操作已有代码路径，**部分**指仍有明确差异，**未验证**指没有相应平台或外部服务的端到端证据。每个状态仅适用于该行描述，不能据此推断整个客户端已达到逐像素或全功能一致。

| 功能 | 实现入口 | 现状与限制 |
| --- | --- | --- |
| 运行时发现、安装与启动 | [install](../server/src/install.rs)、[runtime](../server/src/runtime.rs) | **对应**：查找本机运行时、按支持的平台下载并校验运行包、启动独立 `nsh` 配置；未逐平台验证首次联网安装。 |
| DSH 会话连接 | [connection](../server/src/connection.rs)、[follow](../server/src/service/follow.rs) | **对应**：`/connect`、RPC、`/api/remote.mux`、快照、增量、重连和待处理交互。一次跟随一个活动会话，载入窗口有限。 |
| 桌面与移动布局 | [图形端](../client/app/app.tsx)、[页面](../client/app/pages/)、[导航](../client/app/features/sessions/) | **部分**：桌面、紧凑布局及不同设备的页面路由；桌面窄窗不等于 Android 真机，软键盘、系统权限与触控仍需真机验收。 |
| 终端入口与导航 | [壳](../client/tui/layout/shell.tsx)、[启动台](../client/tui/pages/launchpad.tsx)、[欢迎页](../client/tui/pages/welcome.tsx) | **对应**：独立启动台、聊天页头、键盘焦点和场景切换，窄屏按终端格压缩；字标与提示按本项目设计。 |
| 流式回答、推理与用量 | [投影](../server/src/transcript.rs)、[图形聊天](../client/app/features/chat/message-row.tsx)、[终端消息](../client/tui/messages/transcript-row.tsx) | **部分**：按真实推理正文或正数计数显示，流式、重连与历史均有处理；仅在上游提供译文时切换，未实现自动翻译服务。 |
| 富文本、工具与差异 | [图形消息](../client/app/features/chat/message-list.tsx)、[原生卡片](../client/components/native/)、[终端消息](../client/tui/messages/) | **部分**：Markdown、代码、工具输出、并排/统一差异、`dsh-ui`；不能将 `dsh-app` 的文本显示等同交互应用预览。 |
| 审批、问卷与计划审阅 | [交互卡](../client/components/native/interaction-cards.tsx)、[终端问卷](../client/tui/ui/question-card.tsx)、[follow](../server/src/service/follow.rs) | **部分**：按宿主请求回答、拒绝、取消和等待回执；终端支持多题与秘密字段。审批卡可用数据取决于事件，不保证完整补丁预览。 |
| 输入、发送、排队 | [图形输入](../client/app/features/chat/composer.tsx)、[终端输入](../client/tui/ui/composer.tsx)、[会话](../client/shared/sessions.ts) | **部分**：命令、文件候选、草稿、引导/排队/打断；终端另有历史、Vim 子集与扩展编辑器。`!` 和 `!!` 使用独立本地 shell 会话。 |
| 图形端附件 | [粘贴和选择](../client/app/features/chat/composer-files.tsx)、[历史预览](../client/app/features/chat/attachments.tsx)、[本机桥](../server/src/service/clipboard_images.rs) | **对应**：选择文件、粘贴图片、移除草稿、点击查看大图。最多 4 个，每个 5 MiB，合计 10 MiB；发送时才上传，文档展示文件名。通过模拟粘贴、系统选择器回放和本地模拟主机验证，未读取真实剪贴板或发送付费请求。 |
| 会话、工作区、回退和分支 | [会话](../client/tui/pages/sessions.tsx)、[树](../client/tui/pages/session-tree.tsx)、[工作区](../client/app/pages/workspace.tsx)、[分支服务](../server/src/service/branch.rs) | **部分**：会话筛选、切换、置顶、改名和明确边界分叉；不具备所有历史分支的逐条联合视图。 |
| 图形端会话详情 | [详情页](../client/app/features/workspace/session-detail.tsx) | **对应**：轨迹、改动、文件、进度、上下文常驻，子代理和后台按需出现；不是固定八个标签。 |
| 终端侧栏与状态 | [分栏](../client/tui/layout/split-side-panel.tsx)、[状态栏](../client/tui/ui/status-line.tsx)、[面板](../client/tui/side-panel/) | **部分**：`Ctrl+B` 九面板、`Alt+Z` 缩放、拖动分隔、状态字段与时间轴；没有动态插件状态字段。 |
| 轨迹、任务与子代理 | [轨迹](../client/tui/side-panel/trace-panel.tsx)、[会话面板](../client/tui/side-panel/session-panels.tsx)、[子代理索引](../server/src/service/children.rs) | **部分**：波形、热点、结构化过滤、后台任务和代理摘要；父子关系不等于完整子会话转录。 |
| 模型与自定义通道 | [模型页](../client/app/pages/providers.tsx)、[目录](../server/src/service/catalog.rs)、[通道](../server/src/channels.rs)、[HTTP](../server/src/http.rs) | **部分**：DSH 模型与强度选择独立于自定义通道。Anthropic Messages、OpenAI Chat 和 Responses 的本地转换以文本与基础用量为主，并非所有工具、推理、流式字段都能无损转换。 |
| 定时任务 | [自动化](../client/app/pages/automation.tsx)、[终端管理](../client/tui/pages/management.tsx)、[管理接口](../server/src/service/management.rs) | **部分**：宿主目录、保存、立即运行和删除；图形端有历史翻页，终端未提供同等历史视图。 |
| MCP 与插件 | [扩展页](../client/app/pages/extensions.tsx)、[终端管理](../client/tui/pages/management.tsx)、[来源核验](../client/tui/pages/plugin-inspection.ts) | **部分**：连接器配置与状态、扫描导入、插件与市场操作。终端包含安装前来源核对和显式信任，不等于完整的脚本授权与版本豁免管理；扫描导入入口在图形端。 |
| 设备、远程帐号与 SSH | [设备页](../client/app/pages/devices.tsx)、[远程帐号](../client/app/pages/remote-account.tsx)、[网关](../server/src/service/gateway.rs)、[主机探测](../server/src/remote.rs) | **部分**：设备配对、帐号与主机配置；SSH 探测不等于建立远程工作区，设备信任不等于授权访问模型或工具。跨设备真实网络流程未验证。 |
| 导出与恢复点 | [服务入口](../server/src/service.rs)、[回放包](../server/src/remote.rs)、[配置存储](../server/src/store.rs) | **部分**：会话导出、回放包、脱敏配置分享码和创建恢复点。回放包包含会话内容，分享前需要自行核对；不是自动脱敏的公开链接。 |
| 终端模拟器 | [PTY](../server/src/pty.rs)、[终端组件](../client/components/terminal/) | **对应**：原生终端、多标签、输入、增量读取、调整尺寸和关闭。不同终端与移动端键盘兼容性未逐一实测。 |
| 外部 JSONL 导入 | [迁移](../server/src/migrate.rs)、[选择器](../client/tui/ui/overlays.tsx) | **部分**：五个来源、按来源预览和转换用户/助手文本，非完整跨工具会话复制。 |
| 引导、偏好与诊断 | [引导](../client/tui/pages/onboarding.tsx)、[设置](../client/tui/pages/settings.tsx)、[快捷键](../client/shared/keymap-config.ts)、[图形设置](../client/app/pages/directory.tsx) | **部分**：中英文、内置偏好、可配置按键与诊断；终端不包含原版所有动态插件设置、主题包或厂商接入流程。 |
| 范围外 | 项目约定 | Agent Hive 房间、Gemini、娱乐功能、虚拟宠物、动漫吉祥物及自定义主题包不计入对照。 |
