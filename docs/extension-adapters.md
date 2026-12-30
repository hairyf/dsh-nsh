# App、TUI 和动作扩展

[入门](extensions.md) · [DSH 槽位](extension-slots.md) · [可安装类型声明](../packages/sdk/adapters.d.ts) · [双端示例](../packages/cli/template/entry.js)

在同一个同步的 `apply(ctx)` 里注册两端。`meta.id` 标识适配器，`meta.packageName` 必须匹配 npm 包名。多个入口可以共享同一份 `meta` 和业务状态。内置状态检查会核对插件是否安装、启用、可用及其必需组件。`requiredRows` 是需要启用的 Cordis 组件 ID，`desktopOnly` 限制图形入口，`title` 和 `description` 同时提供简体中文和英文。

**编辑器末尾按钮和侧栏页面**

```tsx
const meta = {
  id: "org.example.notes", packageName: "dsh-plugin-notes", icon: "puzzle",
  title: { zh: "笔记", en: "Notes" }, description: { zh: "会话笔记", en: "Session notes" },
} as const;
const { Badge, Button } = ctx.ui;
const show = () => ctx.store.showNotice("Notes", ctx.store.activeSessionId() ?? "Draft");
ctx.app.register({
  meta,
  mountPoints: ["app.composer.end", "app.sidebar"],
  composerEnd: ({ Trigger }) => <Trigger testID="notes" label="Notes" onPress={show} />,
  sidebarItem: t => ({ id: meta.id, icon: "puzzle", page: "plugin:notes", label: t("笔记", "Notes") }),
  sidebarPage: {
    page: "plugin:notes",
    render: p => <Button label={p.compact ? "Back" : "Back to chat"} onPress={() => p.navigate("chats")} />,
  },
});
```

## App 注册表

把下表的名称放入 `mountPoints`，并在同一个适配器上提供对应字段。例如会话行前缀和标题共用一个 `sessionBadge`，按 `header` 区分。表中的 `t` 接收中文、英文两个参数。

| 挂载点 | 字段与写法 | 触发及约束 |
| --- | --- | --- |
| `app.palette` | `palette: { kind: "plugin:notes", loading: () => "Loading", rows: (s, close) => [{ id: "open", label: "Notes", run: close }] }` | 选择器按 kind 匹配，支持 keywords、note、checked、disabled，配合下文命令使用。 |
| `app.session.leading` | `sessionBadge: p => <Badge label={p.session?.().unread ? "New" : "N"} />` | 会话行状态列，内置状态和归档会话优先。使用列出的 session 快照。 |
| `app.session.header` | `sessionBadge: p => <Badge label={p.sessionId} />` | 活动会话标题，header 为 true，session 快照可缺省。 |
| `app.session.hover` | `sessionHover: (s, item) => ({ icon: "puzzle", label: item.title, note: item.preview })` | 悬停只读摘要，无内容返回 null。 |
| `app.composer.end` | `composerEnd: p => <p.Trigger testID="note" label="Notes" onPress={show} />` | 主 DSH 编辑器右侧入口，Trigger 继承宿主宽度和无障碍设置。 |
| `app.composer.dock` | `composerDock: () => <Badge label="Notes" />` | 主 DSH 编辑器工具行下方。 |
| `app.mode` | `mode: p => <p.Frame layout={layout} SidebarBody={Sidebar} Content={Content} />` | 提供 ModeLayout 的尺寸、折叠、搜索和抽屉状态。按 scope 保存草稿，suspended() 时收起弹层。modeSessionIds 可隔离模式会话，notifications.accepts 和 subscribe 按设备与路径分发通知。 |
| `app.settings` | `settings: t => [{ id: "notes", title: t("笔记", "Notes"), icon: "puzzle", detail: "", keywords: "notes", render: p => <Button label="Back" onPress={p.back} /> }]` | 设置分区，select(id) 在组内导航，settingsGroupTitle 可覆盖组标题。 |
| `app.configuration` | `configuration: { render: p => <>{p.components}</> }` | 插件详情配置页，visible 控制入口。只有必配项才提供 configured，离线或权限未知返回 undefined。 |
| `app.launcher` | `launcherItem: t => ({ id: meta.id, tab: "plugin:notes", icon: "puzzle", label: t("笔记", "Notes") })` | 工作区新标签页，tab 与 workspaceSlot.tab 一致。 |
| `app.library` | `library: { page: "connectors", section: p => <>{p.actions}</>, itemExtras: p => <Badge label={p.itemKey} /> }` | 连接器页分区和每项详情，首个分区收到 actions，按 single、narrow 响应布局。 |
| `app.workspace.tab` | `workspaceSlot: { tab: "plugin:notes", commands: ["notes"], display: ["puzzle", "笔记", "Notes"], render: p => <Badge label={p.initialValue ?? "Notes"} /> }` | 按 tab 和实例键挂载。active() 控制后台工作，resources 可向概览提供资源列表和图标。 |
| `app.workspace.provider` | `workspaceProvider: { create: (s, navigate, openCreator) => controller }` | 选第一个活动提供方。控制器实现 isProject、connected、busy、reveal、reconnect、disconnect、initInstructions、Controls 和 dispose。可提供 localSources、Creator、OverviewSection、sessionNotice。 |
| `app.sidebar` | `sidebarItem` 和 `sidebarPage` 见上方完整示例 | 两者 page 同为 plugin: 前缀。visible(store) 控制展示，order 小的靠前。 |
| `app.preview.overlay` | `previewOverlay: { key: "notes", render: p => <Badge label={String(p.frameRate)} /> }` | 仅当预览数据含同键图层时挂载，接收 data、width、height、frameRate。图层忽略指针事件。 |

## 终端和命令

`tui.side-panel` 的 `panelSlot` 提供侧栏，使用 `plugin:` 前缀的 id，num 为插入顺序，commands 中写去掉斜杠的命令。create(store, visible) 返回 pending、submit、render 三个函数。按 visible() 控制轮询，render(surface) 可使用 width()、rows()、scroll(by)、hint(read) 和 panel.bind(handler)。终端的 surface.t 参数顺序是英文、中文。可运行示例在 CLI 模板中。

```ts
ctx.commands.register({ meta, name: "notes", overlay: "plugin:notes", start() {} });
ctx.tui.register({
  meta, mountPoints: [],
  overlay: {
    id: "plugin:notes", drafts: true,
    choices: (store, close) => [{ label: "Show notes", run: () => { show(); close(); } }],
  },
});
```

`overlay.id` 与命令的 overlay 及 App palette.kind 一致。drafts 允许草稿态，choices 可指定 confirm，密钥输入使用 secret.valid 和 secret.submit。直接转交 DSH 的命令用 `ctx.commands.register({ meta, name: "notes", usage: "notes <text>" })`。命令名应与后端已实现的命令一致。

## 编辑器、消息与队列

```tsx
ctx.actions.register({
  watch(store) { /* 在这里订阅设备状态，使用 NSH cleanup 清理 */ },
  beforeSend() { /* 发送前收起临时界面 */ },
  composer(store, editor) {
    return {
      active: () => false, width: () => 32, cancel() {},
      render: () => <Button label="+" disabled={editor.blocked()}
        onPress={() => editor.change(editor.value() + " #note")} />,
    };
  },
  message(store, item, button) {
    return {
      active: () => false,
      render: () => <Badge label={String(item().turn)} />,
      menu: Action => <Action icon="puzzle" label="Notes" run={show} />,
    };
  },
  pending: (store, prompt) => <Badge label={prompt().failed ? "Retry" : "Queued"} />,
});
```

编辑器的 owner() 标识草稿归属，异步完成后先核对归属。active() 表示组件正在占用交互，cancel() 负责放弃临时输入。message 的 item 是访问器，button() 提供宿主按钮样式。pending 仅用于可操作的排队消息。

`ctx.effect(start)` 立即开始一项资源订阅，start 返回清理函数。注册函数返回可提前调用的释放函数，宿主在禁用、卸载、断开和换机时逆序清理。`ctx.request<T>(action, args)` 通过当前设备的 RPC 发起调用，作用域失效后拒绝旧结果。
