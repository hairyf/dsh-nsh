# 双端功能对照矩阵

图形端参考 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go)，终端参考 [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)，会话遵循 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 协议。**对应**表示该行行为有实现，**部分**标明差异，**未验证**指缺少端到端实测。详见 [TUI 对照与复验](tui-parity.md)。

| 功能 | 状态 | 行为与限制 |
| --- | --- | --- |
| [运行时](architecture.md#zero-config-runtime-lifecycle) | 对应 | 发现、下载校验与独立 `nsh` 配置启动。首次联网安装未逐平台验证。 |
| [会话连接](../server/src/service/follow.rs) | 对应 | `/connect`、RPC、`/api/remote.mux`、快照、增量、重连与待处理交互。一次跟随一个活动会话，载入窗口有限。 |
| [桌面与移动布局](../client/app/app.tsx) | 部分 | 支持桌面、紧凑布局和设备路由。软键盘、系统权限和触控需真机验收。 |
| [终端入口](../client/tui/layout/shell.tsx) | 对应 | 启动台、聊天页头、焦点、场景切换与窄屏压缩。字标和提示采用本项目设计。 |
| [流式回答与推理](tui-parity.md#为什么有时看不到思考) | 部分 | 实时、重连与历史按推理正文或正数计数显示。译文由上游提供。 |
| [富文本与工具](../client/components/native/) | 部分 | Markdown、代码、工具、并排或统一差异和 `dsh-ui`。`dsh-app` 仅展示文本。 |
| [审批、问卷和计划](../client/components/native/interaction-cards.tsx) | 部分 | 回答、拒绝、取消并等待回执。终端支持多题和秘密字段。补丁预览取决于事件内容。 |
| [输入与排队](commands.md) | 部分 | 命令、文件候选、草稿、引导、排队、打断。终端另有历史、Vim 子集与扩展编辑。 |
| [图形端附件](../client/app/features/chat/composer-files.tsx) | 对应 | 选文件、粘贴、移除、放大，文档展示文件名。发送时上传，最多 4 个，每个 5 MiB，合计 10 MiB。仅验证模拟粘贴、选择器回放和模拟主机。 |
| [会话和分支](../server/src/service/branch.rs) | 部分 | 筛选、切换、置顶、改名、按边界分叉，缺少全部历史分支联合视图。 |
| [图形端会话详情](../client/app/features/workspace/session-detail.tsx) | 对应 | 常驻轨迹、改动、文件、进度、上下文，按需显示子代理和后台。 |
| [终端侧栏](../client/tui/layout/split-side-panel.tsx) | 部分 | 九面板、缩放、拖动分隔、时间轴和内置状态字段。 |
| [轨迹与任务](../client/tui/side-panel/trace-panel.tsx) | 部分 | 波形、热点、结构化过滤、后台任务与代理摘要。子会话转录有限。 |
| [模型与自定义通道](../server/src/channels.rs) | 部分 | DSH 模型与强度独立于通道。Anthropic Messages、OpenAI Chat、Responses 转换以文本和基础用量为主，工具、推理和流式字段可能丢失。 |
| [定时任务](../client/app/pages/automation.tsx) | 部分 | 宿主目录、保存、运行与删除。仅图形端支持历史翻页。 |
| [MCP 与插件](extensions.md#本机安装) | 部分 | 连接器配置、市场和安装来源确认。扫描导入在图形端。终端脚本授权与版本豁免管理有限。 |
| [设备与 SSH](ssh-workspace.md) | 部分 | 配对、远程账号、主机探测和桌面远程工作区。模型与工具另需授权。跨设备真实网络未验证。 |
| [导出与恢复点](../server/src/remote.rs) | 部分 | 会话导出、脱敏配置分享码与恢复点。回放包含会话内容，分享前需人工核对。 |
| [终端模拟器](../client/components/terminal/) | 对应 | 多标签、输入、增量读取、调整尺寸和关闭。终端和移动键盘兼容性未逐一验证。 |
| [JSONL 导入](../server/src/migrate.rs) | 部分 | 五种来源，按来源预览并转换用户和助手文本。 |
| [引导和偏好](../client/tui/pages/settings.tsx) | 部分 | 中英文、内置偏好、快捷键和诊断。终端动态插件设置、主题包与厂商接入有限。 |

范围外包括 Agent Hive 房间、Gemini、娱乐功能、虚拟宠物、动漫吉祥物和自定义主题包。
