# DSH 原生槽位参考

[开发者入门](extensions.md) · [App、TUI 与动作注册](extension-adapters.md) · [类型](../packages/sdk/index.d.ts) · [DSH 0.4.0-rc.1 声明](../packages/sdk/slots.ts)

在 `apply(ctx)` 里放入下方公共代码，再复制任意表格最后一列的调用。示例用小标签定位挂载点。对编辑器、审批、导航和文件预览这类替换位置，正式组件需要实现表中所述交互。卸载时宿主自动释放注册，也可提前调用返回的函数。

```tsx
const add = ctx.slots.register;
const { Badge } = ctx.ui;
const Mark = () => <Badge label="Demo" />;
const Wrap: import("@dsh-nsh/sdk").SlotComponent = p => <>{p.children}<Mark /></>;
const Match: import("@dsh-nsh/sdk").SlotComponent = p => <Badge label={String(p.matched)} />;
```

组件总能读取 `p.store`、`p.Slot` 和 `p.sessionId`。行内还可以读取表格第一列列出的字段。会话行传入该行的 ID，其他位置默认跟随活动会话。`root` 作用于应用，`session` 和 `session-maybe` 沿用上游声明。新草稿、欢迎区和未打开会话时可能缺少 ID，涉及会话写入的操作先检查 ID。`key` 是运行时匹配值，表中的包名、设备、行类型和工具名应换成实际目标。

- `single` 使用一个组件。`keyed` 为每个键选一个组件。缺少匹配时显示原有内容。
- `list` 要求唯一的 `id`，按 `order` 升序展示。`hoc` 同样要求 `id`，按 `order` 从外到内包裹，未指定键的包装器匹配所有键。
- `priority` 默认为 0，较小的值优先。同一位置同一优先级重复声明会报错。`chain` 依次运行 `select`，首个非空值成为 `matched`，返回 `null` 或 `undefined` 继续尝试。
- `inject: p => ({ ... })` 计算附加字段。`ctx.slots.inject(name, start)` 在声明出现时启动并在消失时执行返回的清理函数。`registerFactory` 使用带 `scope` 的选项，`factory(name)?.component` 读取工厂组件。自定义子槽由父注册的 `children` 声明，父组件中用 `<p.Slot store={p.store} name="org.example.child" owner={{ value: 1 }} />` 渲染。

以下 159 个入口映射到 NSH 控件。菜单、选择区、Markdown 和工作区等传入 NSH 页面数据。Web 侧 React hooks 和 Store seats 需要由作者改写为 NSH 信号和上下文。

## 应用框架与菜单

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 按设备作用域附加投屏层，读取 device。 | keyed · root | `add({ name: "app-cast.overlay", key: ctx.store.deviceScope() }, Mark)` |
| 会话右键菜单内容，读取 session。 | keyed · root | `add({ name: "contextMenu.content", key: "session" }, Mark)` |
| 会话右键菜单图标，读取 session。 | keyed · root | `add({ name: "contextMenu.icon", key: "session" }, Mark)` |
| 诊断浮层打开时，在宿主根页面追加诊断内容。 | list · root | `add({ name: "devtools.bottom.tab", id: "org.example.demo", order: 20 }, Mark)` |
| 按页面键接管对话页，读取 compact。 | keyed · root | `add({ name: "main", key: "conversation" }, Mark)` |
| 接管对话页主体及详情布局，读取 compact。 | single · session-maybe | `add({ name: "main.conversation" }, Mark)` |
| 接管对话页详情面板，读取 details。 | single · root | `add({ name: "rightbar" }, Mark)` |
| 会话详情内容，读取 details，外层为 rightbar。 | single · session | `add({ name: "rightbar.session" }, Mark)` |
| 应用主布局下方的单个常驻区域。 | single · root | `add({ name: "shell.bottom" }, Mark)` |
| 应用主布局之前的全局区域。 | single · root | `add({ name: "shell.leading" }, Mark)` |
| 主布局之后挂载弹层，组件自行控制 Sheet 的 open。 | list · root | `add({ name: "shell.overlay", id: "org.example.demo", order: 20 }, Mark)` |
| 按业务状态选择配额提示，返回 null 让下一项尝试。 | chain · root | `add({ name: "shell.quota-notice", select: p => p.store.engineReady() ? true : null }, Match)` |

## 插件管理

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 连接器列表末尾添加自定义连接器入口。 | single · root | `add({ name: "connectors.custom" }, Mark)` |
| 插件搜索栏手动安装前追加动作。 | list · root | `add({ name: "plugins.add.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 插件详情页按 npm 包名显示启用信息，读取 bundle。 | keyed · root | `add({ name: "plugins.bundle.activation", key: "dsh-plugin-example" }, Mark)` |
| 插件详情按 npm 包名渲染配置，读取 bundle。 | keyed · root | `add({ name: "plugins.bundle.config", key: "dsh-plugin-example" }, Mark)` |
| 插件详情配置前追加设置行，按 bundle.name 过滤。 | list · root | `add({ name: "plugins.bundle.settings", id: "org.example.demo", order: 20 }, Mark)` |
| 插件卡片操作区追加动作，读取 bundle。 | list · root | `add({ name: "plugins.detail.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 插件名和版本旁添加标签，读取 bundle。 | list · root | `add({ name: "plugins.detail.badge", id: "org.example.demo", order: 20 }, Mark)` |
| 插件详情组件列表前追加说明，读取 bundle。 | list · root | `add({ name: "plugins.detail.section", id: "org.example.demo", order: 20 }, Mark)` |
| 插件列表分组前插入条目，读取 query 自行筛选。 | list · root | `add({ name: "plugins.item", id: "org.example.demo", order: 20 }, Mark)` |
| 插件卡片操作区按 npm 包名匹配控件，读取 bundle。 | keyed · root | `add({ name: "plugins.item.control", key: "dsh-plugin-example" }, Mark)` |
| 插件标题行按 npm 包名匹配预览，读取 bundle。 | keyed · root | `add({ name: "plugins.item.preview", key: "dsh-plugin-example" }, Mark)` |
| 组件行配置，key 为 row.rowId，读取 row、bundle。 | keyed · root | `add({ name: "plugins.row.config", key: "org-example-dsh-greeting" }, Mark)` |
| 详情页按 npm 包名添加专属分区，读取 bundle。 | keyed · root | `add({ name: "plugins.section.detail", key: "dsh-plugin-example" }, Mark)` |
| 插件搜索工具行追加切换入口，读取 query。 | list · root | `add({ name: "plugins.tab", id: "org.example.demo", order: 20 }, Mark)` |

## 对话与欢迎页

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 独立审批卡，读取 request 并保留明确的用户决策入口。 | single · session | `add({ name: "conversation.approval.detail" }, Mark)` |
| 按 sessionId 和 compact 选择自定义编辑器，匹配后接管输入和发送。 | chain · session | `add({ name: "conversation.composer", select: p => p.sessionId ?? null }, Match)` |
| 替换编辑器上方的控制栏，读取 embedded。 | single · session-maybe | `add({ name: "conversation.composer.bar" }, Mark)` |
| 主 DSH 编辑器控制栏下追加整行，位于 input.dock 之后。 | list · session | `add({ name: "conversation.composer.dock", id: "org.example.demo", order: 20 }, Mark)` |
| 替换对话标题栏，读取 compact，调用 create() 开新对话。 | single · session-maybe | `add({ name: "conversation.header" }, Mark)` |
| 在标题栏操作按钮前显示单个控件。 | single · root | `add({ name: "conversation.header.leading" }, Mark)` |
| 已连接空会话中的预设按钮，读取 preset，调用 open()。 | single · session-maybe | `add({ name: "conversation.hero.agentPreset" }, Mark)` |
| 空会话欢迎区顶部，替换默认星形图标。 | single · root | `add({ name: "conversation.hero.brand.mark" }, Mark)` |
| 包裹欢迎图标、问候和提示，读取 compact，渲染 children。 | hoc · root | `add({ name: "conversation.hero.frame", id: "org.example.demo", order: 20 }, Wrap)` |
| 包裹问候标题，渲染 children 保留本地化问候。 | hoc · root | `add({ name: "conversation.hero.headline", id: "org.example.demo", order: 20 }, Wrap)` |
| 问候标题下追加空会话选项，此时 sessionId 可为空。 | list · session | `add({ name: "conversation.hero.options", id: "org.example.demo", order: 20 }, Mark)` |
| 已连接欢迎页的工作区按钮，使用 title 和 open()。 | single · root | `add({ name: "conversation.hero.workspace" }, Mark)` |
| 工作区选择按钮下展示目录操作，读取 title。 | single · root | `add({ name: "conversation.hero.workspace.directoryFlow" }, Mark)` |
| 工作区按钮前的标记，读取 title。 | list · session | `add({ name: "conversation.hero.workspace.mark", id: "org.example.demo", order: 20 }, Mark)` |
| 主 DSH 编辑器处于计划模式时追加审核操作，读取 goal。 | list · session | `add({ name: "conversation.plan-review.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 替换对话主体，读取 compact，标题与右栏由外层提供。 | single · session | `add({ name: "conversation.session" }, Mark)` |
| 会话标题栏外层，读取 compact 和 create，优先于 conversation.header。 | single · session | `add({ name: "conversation.session.header" }, Mark)` |
| 标题栏右侧追加会话操作。 | list · session | `add({ name: "conversation.session.header.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 标题栏工具区末端显示角标，读取 details。 | single · session | `add({ name: "conversation.session.header.corner" }, Mark)` |
| 在标题栏补充父子会话关系，读取 parent、child。 | single · session | `add({ name: "conversation.session.header.lineage" }, Mark)` |
| 会话操作后追加辅助按钮。 | list · session | `add({ name: "conversation.session.header.utilities", id: "org.example.demo", order: 20 }, Mark)` |
| 标题栏追加视图切换，读取 details。 | list · root | `add({ name: "conversation.session.header.views.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 轨迹每轮展开步骤前的图片，读取 turn。 | single · session | `add({ name: "conversation.trajectory.images" }, Mark)` |
| 用户消息普通文本正文，读取 item、text。 | keyed · session | `add({ name: "conversation.user.text.node", key: "text" }, Mark)` |
| 对话标题栏和会话主体之间追加视图，读取 compact。 | list · session | `add({ name: "conversation.view", id: "org.example.demo", order: 20 }, Mark)` |

## 消息与回复

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 消息列表与编辑器之间，读取 compact。 | single · session | `add({ name: "conversation.chat.aside" }, Mark)` |
| 回复停止流式输出且操作区可见时追加按钮，读取 item。 | list · session | `add({ name: "conversation.chat.assistant-actions", id: "org.example.demo", order: 20 }, Mark)` |
| 命令行按 command.text 的第一个词匹配，读取 command。 | keyed · session | `add({ name: "conversation.chat.commandview", key: "/help" }, Mark)` |
| 替换消息列表，读取 compact 和当前来源的 sessionId。 | single · session | `add({ name: "conversation.chat.flow" }, Mark)` |
| 包装整段助手 Markdown，key 取首个围栏语言，读取 item、text 并返回 children。 | hoc · session | `add({ name: "conversation.chat.markdown.fence", id: "org.example.demo", order: 20, key: "ts" }, Wrap)` |
| 替换助手附件区，使用 item.attachments。 | single · session | `add({ name: "conversation.chat.message.images" }, Mark)` |
| 按 row.kind 选择整行渲染器，读取 row，可取 user、assistant、tool、notice 等。 | keyed · session | `add({ name: "conversation.chat.node", key: "notice" }, Mark)` |
| 展开单条思考时渲染 text，读取 item。 | single · session | `add({ name: "conversation.chat.reasoning.body" }, Mark)` |
| 消息操作栏中追加选区操作，读取 item，选区由组件维护。 | list · session | `add({ name: "conversation.chat.selection-actions", id: "org.example.demo", order: 20 }, Mark)` |
| 消息操作栏按 item.role 匹配交互组件。 | keyed · session | `add({ name: "conversation.chat.text-interaction", key: "assistant" }, Mark)` |
| 助手回复操作区末尾追加本轮摘要，读取 item.turn。 | list · session | `add({ name: "conversation.chat.turnTail", id: "org.example.demo", order: 20 }, Mark)` |
| 有正文或附件的用户消息下方，读取 item。 | list · session | `add({ name: "conversation.chat.user-actions", id: "org.example.demo", order: 20 }, Mark)` |
| 在附件和正文前显示匹配结果，select 从 item 取值。 | chain · session | `add({ name: "conversation.chat.user.before", select: p => p.item?.text ?? null }, Match)` |
| 替换用户附件区，读取 item.attachments。 | single · session | `add({ name: "conversation.chat.user.images" }, Mark)` |

## 输入框与模型

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 输入框附件后、草稿评论前的状态区，读取 embedded。 | single · session | `add({ name: "conversation.input.activity" }, Mark)` |
| 主输入框已选文件列表，接管附件展示。 | single · session-maybe | `add({ name: "conversation.input.attachments" }, Mark)` |
| 主 DSH 输入工具行下方，位于 composer.dock 前。 | list · session | `add({ name: "conversation.input.dock", id: "org.example.demo", order: 20 }, Mark)` |
| 非嵌入编辑器权限按钮前，适合短按钮。 | list · session | `add({ name: "conversation.input.left", id: "org.example.demo", order: 20 }, Mark)` |
| 桌面工具行或移动标题栏的整个模型选择器，使用 label、open()。 | single · session | `add({ name: "conversation.input.model" }, Mark)` |
| 模型选择器内部的触发按钮，读取 model、label。 | single · session | `add({ name: "conversation.input.model.label" }, Mark)` |
| 主模型选择浮层底部追加选项，读取 rows，调用 close()。 | list · session | `add({ name: "conversation.input.model.options", id: "org.example.demo", order: 20 }, Mark)` |
| 主模型浮层底部自定义面板，读取 rows 和 close。 | keyed · session | `add({ name: "conversation.input.model.pane", key: "model" }, Mark)` |
| 模型按钮前的团队图标，读取 model。 | single · session | `add({ name: "conversation.input.model.teamIcon" }, Mark)` |
| 主 DSH 输入工具栏下的弹层入口，组件可返回 Sheet。 | list · session | `add({ name: "conversation.input.overlay", id: "org.example.demo", order: 20 }, Mark)` |
| 非嵌入编辑器权限按钮，使用 label 和 open()。 | single · session | `add({ name: "conversation.input.permission" }, Mark)` |
| 草稿和附件均为空时在输入控件前显示辅助提示，读取 placeholder。 | chain · session | `add({ name: "conversation.input.placeholder", select: p => p.placeholder ?? null }, Match)` |
| 工具栏中目标卡的位置，检查 goal.active 后渲染目标。 | single · session | `add({ name: "conversation.input.plan" }, Mark)` |
| 引用条按 browser、code、text 选择图标，读取 quote。 | keyed · session | `add({ name: "conversation.input.reference.icon", key: "code" }, Mark)` |
| 主 DSH 编辑器就绪后，在内置扩展动作前追加控件。 | list · session | `add({ name: "conversation.input.right", id: "org.example.demo", order: 20 }, Mark)` |

## 会话概览

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 概览活动行图标，按 subagents 或 jobs，读取 activity、kind。 | keyed · session | `add({ name: "conversation.session.panel.activity.icon", key: "jobs" }, Mark)` |
| 概览活动行标题后添加动作，读取 activity、kind。 | keyed · session | `add({ name: "conversation.session.panel.activity.item.actions", key: "subagents" }, Mark)` |
| 概览活动行标题，读取 activity.title、kind。 | keyed · session | `add({ name: "conversation.session.panel.activity.item.content", key: "jobs" }, Mark)` |
| 展开概览分组时的附加详情，读取 activity、kind。 | keyed · session | `add({ name: "conversation.session.panel.activity.item.details", key: "subagents" }, Mark)` |
| 展开后台任务分组时替换状态，读取 activity.status。 | keyed · session | `add({ name: "conversation.session.panel.activity.item.status", key: "jobs" }, Mark)` |
| 概览工具后、工作区提供方前添加环境信息，读取 details。 | list · session | `add({ name: "conversation.session.panel.environment.row", id: "org.example.demo", order: 20 }, Mark)` |
| 有活动会话时向概览追加分组，读取 details。 | list · session | `add({ name: "conversation.session.panel.section", id: "org.example.demo", order: 20 }, Mark)` |
| 概览分组标题动作，读取 kind，调用 showAll()。 | keyed · session | `add({ name: "conversation.session.panel.section.actions", key: "subagents" }, Mark)` |

## 变更审查

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 交付文件链接前追加动作，读取 file.path。 | list · session | `add({ name: "deliverables.file.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 变更文件头后添加交付审核操作，读取 file、path。 | list · session | `add({ name: "deliverables.review.file.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 变更面板工具栏前追加请求操作，读取 state。 | list · session | `add({ name: "forge.change-request.card.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 变更文件标题下追加菜单入口，读取 file、path。 | list · session | `add({ name: "forge.changes.file.menu", id: "org.example.demo", order: 20 }, Mark)` |
| 变更工具栏前追加动作，读取 state。 | list · session | `add({ name: "forge.changes.toolbar", id: "org.example.demo", order: 20 }, Mark)` |
| 已存在的行评论旁追加操作，读取 file、comment。 | list · session | `add({ name: "forge.diff.comment.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 按 comment 或 selection 选择差异标注，读取 file、annotation。 | keyed · session | `add({ name: "forge.diff.line.annotation", key: "comment" }, Mark)` |
| 变更面板末尾展示审核会话，读取 state、path。 | single · session | `add({ name: "forge.review.conversation" }, Mark)` |

## 设置与设备

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 桌面设置侧栏列表前追加动作，使用 select、close。 | list · root | `add({ name: "settings.action", id: "org.example.demo", order: 20 }, Mark)` |
| 替换设置返回按钮，调用 close()。 | single · root | `add({ name: "settings.close" }, Mark)` |
| 通用设置内置分组后追加一组设置。 | list · root | `add({ name: "settings.general.group", id: "org.example.demo", order: 20 }, Mark)` |
| 通用设置对话卡片下追加数据管理行。 | list · root | `add({ name: "settings.general.group.data.item", id: "org.example.demo", order: 20 }, Mark)` |
| 界面卡片底部添加显示选项。 | list · root | `add({ name: "settings.general.group.display.item", id: "org.example.demo", order: 20 }, Mark)` |
| 对话卡片底部添加交互设置。 | list · root | `add({ name: "settings.general.group.interaction.item", id: "org.example.demo", order: 20 }, Mark)` |
| 对话卡片交互设置之后添加通知设置。 | list · root | `add({ name: "settings.general.group.notifications.item", id: "org.example.demo", order: 20 }, Mark)` |
| 通用设置数据管理行下方追加更新选项。 | list · root | `add({ name: "settings.general.group.updates.item", id: "org.example.demo", order: 20 }, Mark)` |
| 通用设置扩展分组后追加独立项目。 | list · root | `add({ name: "settings.general.item", id: "org.example.demo", order: 20 }, Mark)` |
| 设置侧栏顶部添加标题内容，使用 close。 | single · root | `add({ name: "settings.header" }, Mark)` |
| 账户菜单设置入口前添加快捷入口，使用 navigate。 | single · root | `add({ name: "settings.launcher" }, Mark)` |
| 账户菜单设置前添加通知入口，使用 navigate。 | single · root | `add({ name: "settings.launcher.notifications" }, Mark)` |
| 提供商列表或详情下方追加说明，读取 providerId。 | list · root | `add({ name: "settings.models.footer", id: "org.example.demo", order: 20 }, Mark)` |
| 按提供商 ID 在卡片底部添加内容，读取 provider。 | keyed · root | `add({ name: "settings.models.provider-card", key: "deepseek" }, Mark)` |
| 首次模型设置登录区，使用 back、other 处理导航。 | single · root | `add({ name: "settings.models.sign-in" }, Mark)` |
| 通用设置顶部显示单条提示。 | single · root | `add({ name: "settings.notice" }, Mark)` |
| 首次模型设置登录前显示引导，使用 back。 | list · root | `add({ name: "settings.onboarding", id: "org.example.demo", order: 20 }, Mark)` |
| 移动设备管理页远程账户卡片位置。 | single · root | `add({ name: "settings.remoteConnection.content" }, Mark)` |
| 移动设备管理页 SSH 卡片之后添加连接方式。 | list · root | `add({ name: "settings.remoteConnection.extensions", id: "org.example.demo", order: 20 }, Mark)` |
| 设置目录和侧栏列表前追加分区，读取 query、select。 | list · root | `add({ name: "settings.section", id: "org.example.demo", order: 20 }, Mark)` |
| 桌面设置导航行图标前追加标记，读取 section。 | list · root | `add({ name: "settings.section.icon", id: "org.example.demo", order: 20 }, Mark)` |
| 账户菜单的设置总入口，使用 navigate。 | single · root | `add({ name: "settings.trigger" }, Mark)` |

## 侧栏与工作区

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 接管侧栏整体，读取 rail、navigate。 | single · root | `add({ name: "sidebar" }, Mark)` |
| 侧栏导航开头的品牌图标，读取 rail。 | single · root | `add({ name: "sidebar.brand.mark" }, Mark)` |
| 展开侧栏时显示品牌名称。 | single · root | `add({ name: "sidebar.brand.name" }, Mark)` |
| 经典模式新会话按钮，调用 newChat()，读取 rail。 | single · session | `add({ name: "sidebar.chat.conversation" }, Mark)` |
| 账号区域上方追加动作，读取 rail。 | list · root | `add({ name: "sidebar.footer.action", id: "org.example.demo", order: 20 }, Mark)` |
| 侧栏头部与内容间插入面板列表，读取 rail。 | list · root | `add({ name: "sidebar.panellist", id: "org.example.demo", order: 20 }, Mark)` |
| 侧栏面板列表之后追加动作，读取 rail。 | list · root | `add({ name: "sidebar.panellist.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 侧栏内容底部、页脚动作之前追加内容，读取 rail。 | list · root | `add({ name: "sidebar.panellist.trailing", id: "org.example.demo", order: 20 }, Mark)` |
| 包裹会话右键菜单，读取 session，渲染 children 保留内置操作。 | hoc · root | `add({ name: "sidebar.session.action", id: "org.example.demo", order: 20 }, Wrap)` |
| 就绪会话悬停或菜单打开时出现，读取 session。 | list · root | `add({ name: "sidebar.session.row.hover", id: "org.example.demo", order: 20 }, Mark)` |
| 会话行状态栏加入图标，读取 session。 | list · root | `add({ name: "sidebar.session.row.leading", id: "org.example.demo", order: 20 }, Mark)` |
| 会话标题之后追加标记，读取 session。 | list · root | `add({ name: "sidebar.session.row.trailing", id: "org.example.demo", order: 20 }, Mark)` |
| 设置触发控件内层，调用 navigate。 | single · root | `add({ name: "sidebar.settings" }, Mark)` |
| 会话标题栏侧栏控制区标记。 | single · root | `add({ name: "sidebar.toggle.badge" }, Mark)` |
| 展开经典侧栏时接管工作区工具栏和列表。 | single · root | `add({ name: "sidebar.workspaces" }, Mark)` |
| 工作区创建器可用时添加目录入口，读取 creator。 | single · root | `add({ name: "sidebar.workspaces.directoryFlow" }, Mark)` |
| 工作区栏处于非搜索状态时追加动作。 | list · root | `add({ name: "sidebar.workspaces.header.action", id: "org.example.demo", order: 20 }, Mark)` |
| 会话行菜单和右键菜单追加菜单项，读取 session。 | list · root | `add({ name: "sidebar.workspaces.session.menu.item", id: "org.example.demo", order: 20 }, Mark)` |
| 会话悬停操作与归档按钮之间添加动作，读取 session。 | list · root | `add({ name: "sidebar.workspaces.session.row.action", id: "org.example.demo", order: 20 }, Mark)` |
| 创建工作区弹层打开时附加目录流程，读取 creator。 | single · root | `add({ name: "workspace.dialogs.directoryFlow" }, Mark)` |
| 工作区选择浮层底部追加目录操作，使用 close。 | single · root | `add({ name: "workspace.picker.directoryFlow" }, Mark)` |
| 按通知级别追加工作区提示，读取 notice。 | keyed · root | `add({ name: "workspace.toast", key: "success" }, Mark)` |

## 详情与文件预览

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 按活动 tab 在详情内容前加入自定义视图，读取 tab、open。 | keyed · session | `add({ name: "sidebar.right.pane.tab", key: "files" }, Mark)` |
| 按 tab 替换完整页签按钮，读取 tab、title、selected。 | keyed · session | `add({ name: "sidebar.right.pane.tab.title", key: "changes" }, Mark)` |
| 按 file.kind 替换文件预览，读取 file、path、active。 | keyed · session | `add({ name: "sidebar.right.tab.document", key: "markdown" }, Mark)` |
| 按 file.kind 添加文件动作，读取 file、path、active。 | keyed · session | `add({ name: "sidebar.right.tab.document.action", key: "text" }, Mark)` |
| 文件预览之前追加通用动作，读取 file、path、active。 | list · session | `add({ name: "sidebar.right.tab.document.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 替换文档或 Markdown 的富文本预览，读取 file、path、active。 | single · session | `add({ name: "sidebar.right.tab.document.office.native" }, Mark)` |
| 富文本预览上方添加动作，读取 file、path、active。 | single · session | `add({ name: "sidebar.right.tab.document.office.native.action" }, Mark)` |
| PDF 预览可见时接管内容，读取 file、path、active。 | keyed · session | `add({ name: "sidebar.right.tab.document.office.pdf", key: "pdf" }, Mark)` |
| PDF 预览顶部动作，读取 file、path、active。 | keyed · session | `add({ name: "sidebar.right.tab.document.office.pdf.action", key: "pdf" }, Mark)` |
| 替换非空表格，读取 file 和当前 sheet。 | keyed · session | `add({ name: "sidebar.right.tab.document.office.spreadsheet", key: "table" }, Mark)` |
| 文件无法预览时提供打开方式，读取 file、path、active。 | list · session | `add({ name: "sidebar.right.tab.document.unpreviewable", id: "org.example.demo", order: 20 }, Mark)` |
| 文件页签内容前追加动作，读取 name。 | list · session | `add({ name: "sidebar.right.tab.files.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 接管新页签启动器，使用 open 和 browse。 | chain · session | `add({ name: "sidebar.right.tab.guide", select: p => p.open ?? null }, Match)` |
| 新页签顶部的快捷操作，使用 open。 | list · root | `add({ name: "sidebar.right.tab.guide.actions", id: "org.example.demo", order: 20 }, Mark)` |
| 新页签启动器前的入口，使用 open。 | keyed · session | `add({ name: "sidebar.right.tab.guide.entry", key: "new" }, Mark)` |
| 详情页签条之前添加菜单，读取 tab、open。 | list · session | `add({ name: "sidebar.right.tab.menu.item", id: "org.example.demo", order: 20 }, Mark)` |

## 工具调用

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 工具媒体卡中的文件链接位置，读取 tool、paths。 | single · session | `add({ name: "tool.call.images" }, Mark)` |
| 按 tool.name 替换工具步骤，读取 tool。 | keyed · session | `add({ name: "tool.call.toolview", key: "read" }, Mark)` |
| 工具返回可视卡片时按工具名渲染，读取 tool、block。 | keyed · session | `add({ name: "tool.view.cordis", key: "read" }, Mark)` |
