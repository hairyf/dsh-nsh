# 开发 DSH NSH 扩展

一个 npm 包可以同时提供 Cordis 后端、NSH 的 App 与终端界面，以及原有的 Web 客户端。用 NSH 0.11.1 官方命令检查、签名和打包。[@dsh-nsh/extensions](../packages/extensions/index.d.ts) 采用 [MIT 许可](../packages/extensions/LICENSE)，只提供 TypeScript 声明。运行时 API 由宿主传给扩展。

[创建插件](#创建插件) · [签名与打包](#签名与打包) · [本机安装](#本机安装) · [开发者认证](#开发者认证) · [App 与终端](#app-与终端) · [159 个 DSH 槽位](#dsh-原生槽位参考) · [宿主维护](#宿主维护)

## 创建插件

从本仓库的[双端示例](../plugins/adapt/extension-example)开始。下面的命令在本仓库的上一级目录执行，假设检出目录叫 `dsh-nsh`。示例的开发依赖指向仓库内的类型包，复制到仓库外后把路径指回检出目录。

```sh
cp -R dsh-nsh/plugins/adapt/extension-example dsh-plugin-greeting
cd dsh-plugin-greeting
bun add -d @dsh-nsh/extensions@file:../dsh-nsh/packages/extensions
nsh --version
nsh check .
```

已有插件可直接合入示例的 `nsh.json`、`tsconfig.json` 和 `index.nsh.tsx`，并将 `nsh.json`、`root.pub`、`index.nshpkg` 加入 npm 的 `files`。将示例包名和 ID 换成自己的值，保留现有后端入口、补丁和 Web 文件。

| 根目录文件 | 用途 | 随 npm 分发 |
| --- | --- | --- |
| `package.json` | 包名、版本、入口、`dsh.bundle.patch`、发布清单 | 是 |
| `index.js`、`cordis.patch.yml` | Cordis 后端与组件注册 | 是 |
| `nsh.json` | `id`、`name`、`version`、`build`、`entry` | 是 |
| `tsconfig.json` | 继承 `nsh check .` 生成的 `.nsh/tsconfig.json` | 开发时使用 |
| `index.nsh.tsx` | 默认导出激活函数，可导入 `client/` 下的组件 | 开发时使用 |
| `root.pub` | 本次签发用的根公钥，单行 Base64 | 是 |
| `index.nshpkg` | 官方签名的 NSH 扩展，最大 8 MiB | 是 |
| `client/index.js` | 可选的 DSH Web 入口 | 按需 |

NSH 0.11.1 按入口所在目录查找 `tsconfig.json`。把入口与两个配置文件放在根目录。使用自己控制的反向域名作为 ID，至少两段，每段以小写字母开头，可含小写字母、数字、短横线，总长最多 200 个字符。`dev.dshnsh.*` 由宿主保留。

```tsx
import type { DshNshAPI } from "@dsh-nsh/extensions";

export default function activate(api: DshNshAPI) {
  return api.onEnabled("org.example.dsh.greeting", (ctx) => {
    const { Button } = ctx.ui;
    ctx.slots.register({ name: "conversation.input.right", id: "greeting" }, () => (
      <Button label="Hello" onPress={() => ctx.store.showNotice(ctx.packageName, "Hello!")} />
    ));
  });
}
```

NSH 调用默认导出并接收清理函数。每个扩展为自己的 `nsh.json` 中的 ID 注册一次 `api.onEnabled`。宿主在当前设备就绪、本机授权匹配且后端启用时执行同步回调，`ctx.packageName` 取自已授权的包。将订阅和注册放在回调内，禁用、断开、切换设备或后端重启时宿主释放资源，重新就绪后再挂载。

- `ctx.ui` 提供宿主的 [Button、Badge、Sheet 等控件](../packages/extensions/ui.d.ts)。`ctx.store` 可读取会话、设备和语言，并显示提示。
- `ctx.effect(start)` 立即调用 `start` 并托管它返回的取消函数。注册和订阅均可提前释放。回调也可以返回清理函数，资源按注册逆序释放。
- `ctx.request<T>(action, args)` 通过当前设备的管理 RPC 发起请求，遵循现有权限。上下文失效后拒绝旧结果，写回前还需核对草稿或会话归属。
- NSH 0.11.1 的扩展包不能自带 `rust/root`。需调用宿主已编译的原生模块时，打包命令可用 `--app ../dsh-nsh` 代替 `--host dev.dshnsh.app --api 1.0`。独立后端能力由 Cordis 插件提供。

## 签名与打包

社区插件可以直接发布，用户在接收设备上自行决定是否信任。首次在**仓库外的专用目录**生成根密钥和发布密钥，用根私钥为具体 ID 签发证书。以下示例从插件根目录开始，使用相邻的 `greeting-keys` 目录。

```sh
mkdir ../greeting-keys
nsh keygen ../greeting-keys/root
nsh keygen ../greeting-keys/release
nsh certify --root ../greeting-keys/root.secret --key ../greeting-keys/release.pub --apps org.example.dsh.greeting --days 365 -o ../greeting-keys/release.cert
cp ../greeting-keys/root.pub ./root.pub
```

将根私钥离线保管。日常发版使用发布私钥、证书和根公钥。每次更新递增 `nsh.json` 的整数 `build`，同步两个清单的版本。以下 `nsh publish` 把签名产物写入本地文件。

```sh
nsh check .
nsh publish . --extension --host dev.dshnsh.app --api 1.0 --key ../greeting-keys/release.secret --cert ../greeting-keys/release.cert -o index.nshpkg
nsh verify index.nshpkg --root root.pub
bun pm pack --dry-run
```

核对验签输出中的 ID、宿主、API、版本和构建号。发布清单应包含上表的必需文件，所有 `.secret` 都保存在包外。用既有 npm 流程发布。

## 本机安装

验证安装时使用包含本分支改动的打包版 DSH NSH。检查宿主资源目录中的 `nsh/app.json`，应用 ID 应为 `dev.dshnsh.app`。单独执行 `nsh build client/app/app.tsx` 或 `nsh build client/tui/app.tsx` 只用于检查字节码，这两个入口会得到临时应用 ID。开发服务器也使用单独的加载流程。

1. 在宿主插件管理页安装已发布的 npm 包。已有插件也可以在操作菜单选「安装本机扩展」。宿主读取当前 profile 直接依赖里的固定文件。配对设备经 DSH NSH 管理 RPC 传输，直连官方 DSH gateway 时缺少此接口。
2. 在接收设备核对 npm 名、签名 ID、SHA-256 根指纹及开发者认证状态。选择「信任并安装」后，扩展在本机共享 VM 内运行，能访问宿主数据和权限。取消只保留后端安装。每台设备自行决定是否授权。
3. 在 App 新会话输入区找到 Hello，点击应出现通知。在 TUI 的侧栏面板找到 Greeting。禁用插件检查两个入口撤下，重新启用检查入口恢复。
4. 更新时沿用相同的 ID、包名和根，递增 build。需要换根、改绑或停用发布者时，选择「卸载本机扩展并撤销信任」并重启，清空已载入的模块。新绑定需要再次确认。

| 现象 | 核对项 |
| --- | --- |
| 插件只有后端 | 检查 profile 直接依赖、发布清单、`nsh.json`、`root.pub`、`index.nshpkg`、设备管理 RPC 和客户端宿主版本。 |
| 认证签名无法安装 | 检查客户端版本是否包含该登记、证书有效期、撤销记录和发布公钥，确认本机旧授权已撤销。 |
| 更新被拒绝 | 比较已安装的 build，检查 `nsh --version`、宿主 `dev.dshnsh.app` 和 API `1.0`，再运行 `nsh verify index.nshpkg --root root.pub`。 |
| 挂载点没有出现 | 核对 `packageName`、ID、后端启用状态和入口触发条件，检查 keyed 的键或 chain 的 select 返回值。 |

## 开发者认证

认证标表示 DSH NSH 已核验开发者、npm 包、扩展 ID 与发布公钥的对应关系。认证可选，每台设备仍需用户授权。审核通过后开发者可在证书范围和有效期内自行签名发版。

### 申请 PR

按[PR 模板](../.github/PULL_REQUEST_TEMPLATE/verification.md) 提交申请。创建 PR 时可在比较页面的 URL 中添加 `template=verification.md` 查询参数。使用小写 GitHub 账号或组织名作为目录名，例如 `plugins/verified/alice/`。首次提交两份公开文件。

1. `release.pub` 是 `nsh keygen` 生成的发布公钥。附上可从 npm 维护者身份和源码仓库独立核验的公钥链接。
2. `developer.json` 按以下格式列出插件，`name` 为开发者显示名，`plugins[].name` 是实际 npm 包名。提供源码仓库、npm 版本、提交和控制权证明。

```json
{
  "name": "Alice",
  "github": "alice",
  "plugins": [
    {
      "name": "dsh-plugin-greeting",
      "id": "org.example.dsh.greeting",
      "repository": "https://github.com/alice/dsh-plugin-greeting",
      "proof": "https://www.npmjs.com/package/dsh-plugin-greeting/v/1.0.0"
    }
  ]
}
```

同一开发者新增插件时向 `plugins` 追加一项。CI 检查格式、重复包名、重复 ID、公钥、证书和撤销名单。待签发项显示 `Awaiting maintainer review`。原证书只覆盖已获批的 ID。

### 维护者审核与签发

1. 审核 PR 的文件范围。独立核对申请人对 GitHub 账号、源码仓库、npm 包和 ID 的控制权，以及发布公钥指纹、代码提交和撤销记录。在 PR 记录审核人和结论。
2. 合并通过的公开材料。核实宿主 `nsh.json` 中 `extensions.roots[0]` 与离线项目根公钥一致。在离线签发机上用官方 NSH 命令为获批 ID 签发 365 天证书。多个 ID 逐个重复 `--apps`，只填写精确 ID。使用已审核的公钥，根私钥留在离线介质。

```sh
nsh certify --root /offline/project-root.secret --key plugins/verified/alice/release.pub --apps org.example.dsh.greeting --days 365 -o plugins/verified/alice/release.cert
```

3. 将公开的 `release.cert` 带回维护工作树，在仓库根目录运行以下检查。提交证书和自动生成的 [verified.json](../plugins/verified/verified.json)，关联申请 PR，请另一名维护者复核授权范围、包名、密钥与有效期。名单随宿主版本分发。

```sh
bun scripts/check-verified.ts --write
bun scripts/check-verified.ts
git diff -- plugins/verified
```

### 使用认证证书及撤销

- **认证发布** 从审核通过的仓库版本取出 `release.cert`，在签名命令的 `--cert` 中指定该文件。将该版本 `nsh.json` 的 `extensions.roots[0]` 字符串原样写入插件的 `root.pub`，保留同一发布私钥。重新打包、验签，使用已包含登记记录的宿主安装。由社区根切换到项目根时，用户先撤销旧绑定、重启并重新授权。
- **续签或增加 ID** 复核后移出旧证书，为所有仍有效的 ID 重新签发，更新证书及名单。开发者用新证书重新打包。NSH 在验签时检查有效期。
- **撤销** 将完整发布公钥加入 [revoked.json](../plugins/verified/revoked.json)，重新生成并提交名单。宿主更新后拒绝该发布密钥签名的所有插件，包括社区签名。用户可立即在本机撤销信任。
- **换钥** 撤销旧公钥，提交新公钥和证明，维护者移出旧证书后重新审核、签发并更新名单。

## App 与终端

在同一个 `onEnabled` 回调内同步注册两端。`meta.id` 标识适配器，`meta.packageName` 必须匹配 npm 包名。多个入口可以共享同一份 `meta` 和业务状态。内置状态检查会核对插件是否安装、启用、可用及其必需组件。`requiredRows` 是需要启用的 Cordis 组件 ID，`desktopOnly` 限制图形入口，`title` 和 `description` 同时提供简体中文和英文。

**编辑器末尾按钮和侧栏页面**

```tsx
const meta = {
  id: "org.example.notes", packageName: ctx.packageName, icon: "puzzle",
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

### App 注册表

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

通知适配器可用 `notificationOptions` 声明开关，用 `notificationFilter(store)` 过滤会话。模式插件可在 `notifications.subscribe` 内发布事件、更新实时活动，并用 NSH 的 `cleanup` 清理订阅。对应类型见 [AppPluginAdapter](../packages/extensions/adapters.d.ts)。

### 终端和命令

`tui.side-panel` 的 `panelSlot` 提供侧栏，使用 `plugin:` 前缀的 id，num 为插入顺序，commands 中写去掉斜杠的命令。create(store, visible) 返回 pending、submit、render 三个函数。按 visible() 控制轮询，render(surface) 可使用 width()、rows()、scroll(by)、hint(read) 和 panel.bind(handler)。终端的 surface.t 参数顺序是英文、中文。参见[双端示例](../plugins/adapt/extension-example/index.nsh.tsx)。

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

### 编辑器、消息与队列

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

## DSH 原生槽位参考

在 `onEnabled` 回调中放入下方公共代码，再复制任意表格最后一列的调用。示例用小标签定位挂载点。对编辑器、审批、导航和文件预览这类替换位置，正式组件需要实现表中所述交互。卸载时宿主自动释放注册，也可提前调用返回的函数。

```tsx
const add = ctx.slots.register;
const { Badge } = ctx.ui;
const Mark = () => <Badge label="Demo" />;
const Wrap: import("@dsh-nsh/extensions").SlotComponent = p => <>{p.children}<Mark /></>;
const Match: import("@dsh-nsh/extensions").SlotComponent = p => <Badge label={String(p.matched)} />;
```

组件总能读取 `p.store`、`p.Slot` 和 `p.sessionId`。行内还可以读取表格第一列列出的字段。会话行传入该行的 ID，其他位置默认跟随活动会话。`root` 作用于应用，`session` 和 `session-maybe` 沿用上游声明。新草稿、欢迎区和未打开会话时可能缺少 ID，涉及会话写入的操作先检查 ID。`key` 是运行时匹配值，表中的包名、设备、行类型和工具名应换成实际目标。

- `single` 使用一个组件。`keyed` 为每个键选一个组件。缺少匹配时显示原有内容。
- `list` 要求唯一的 `id`，按 `order` 升序展示。`hoc` 同样要求 `id`，按 `order` 从外到内包裹，未指定键的包装器匹配所有键。
- `priority` 默认为 0，较小的值优先。同一位置同一优先级重复声明会报错。`chain` 依次运行 `select`，首个非空值成为 `matched`，返回 `null` 或 `undefined` 继续尝试。
- `inject: p => ({ ... })` 计算附加字段。`ctx.slots.inject(name, start)` 在声明出现时启动并在消失时执行返回的清理函数。`registerFactory` 使用带 `scope` 的选项，`factory(name)?.component` 读取工厂组件。自定义子槽由父注册的 `children` 声明，父组件中用 `<p.Slot store={p.store} name="org.example.child" owner={{ value: 1 }} />` 渲染。

以下 159 个入口映射到 NSH 控件。菜单、选择区、Markdown 和工作区等传入 NSH 页面数据。Web 侧 React hooks 和 Store seats 需要由作者改写为 NSH 信号和上下文。

### 应用框架与菜单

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

### 插件管理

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

### 对话与欢迎页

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

### 消息与回复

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

### 输入框与模型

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

### 会话概览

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

### 变更审查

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

### 设置与设备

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

### 侧栏与工作区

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

### 详情与文件预览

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

### 工具调用

| 位置与附加字段 | 类型与作用域 | 注册示例 |
| --- | --- | --- |
| 工具媒体卡中的文件链接位置，读取 tool、paths。 | single · session | `add({ name: "tool.call.images" }, Mark)` |
| 按 tool.name 替换工具步骤，读取 tool。 | keyed · session | `add({ name: "tool.call.toolview", key: "read" }, Mark)` |
| 工具返回可视卡片时按工具名渲染，读取 tool、block。 | keyed · session | `add({ name: "tool.view.cordis", key: "read" }, Mark)` |

## 宿主维护

在宿主根目录执行以下命令。prepare 校验 nsh-engine 0.11.1 的 crate 摘要，在 `.audit/nsh-engine` 应用[引擎补丁](../patches/nsh-engine-0.11.1.patch)。Cargo 和 NSH 生成的原生工作区通过根 Cargo.toml 使用该引擎。

```sh
bun install --frozen-lockfile
cargo fetch --locked
nsh check .
bun run test:extensions
bun scripts/test-extension-engine.ts
bun run build
```

构建桌面宿主时从根目录执行 `nsh package . --target windows -o dist/windows`，其他桌面系统将目标换为 `linux` 或 `macos`。终端版使用[仓库打包脚本](../.github/scripts/tui/build.ts)，它会用终端入口和相同的应用 ID 生成包。NSH 0.11.1 的 TUI 启动器直接读取 bundle，引擎补丁在入口执行前从编译时嵌入的 `nsh.json` 恢复扩展配置。同一用户和应用数据目录下的 App 和 TUI 共用本机信任记录，另一端已在运行时，重启后读取最新安装状态。

调整适配器合约后运行 `bun scripts/extension-types.ts` 重新生成发布类型。升级 NSH 时同步更新补丁及摘要，复测冷启动、热安装、试运行、撤销和回滚。参考 [NSH 扩展指南](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/website/zh-CN/docs/extensions.md) 和 [Android 宿主示例](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/crates/nsh-platform-android/tests/extensions/App.tsx)。
