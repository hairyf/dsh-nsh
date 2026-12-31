# 开发 DSH NSH 扩展

同一 npm 包可提供 Cordis 后端、NSH App、终端和 Web 客户端。用 NSH 0.11.1 检查、签名和打包。[@dsh-nsh/extensions](../packages/extensions/index.d.ts) 仅提供 [MIT](../packages/extensions/LICENSE) 类型声明，运行时 API 由宿主传入。

[创建插件](#创建插件) · [依赖与服务](#依赖与服务) · [签名与打包](#签名与打包) · [本机安装](#本机安装) · [开发者认证](#开发者认证) · [内置扩展](#内置扩展) · [App 与终端](#app-与终端) · [159 个 DSH 槽位](#dsh-原生槽位参考) · [宿主维护](#宿主维护)

## 创建插件

在 `dsh-nsh` 的上级目录复制[双端示例](../examples/extension)，将类型依赖指回仓库。

```sh
cp -R dsh-nsh/examples/extension dsh-plugin-greeting
cd dsh-plugin-greeting
bun add -d @dsh-nsh/extensions@file:../dsh-nsh/packages/extensions
nsh --version
nsh check .
```

替换示例包名和 ID。已有插件合入 `nsh.json`、`tsconfig.json` 和 `index.nsh.tsx`，保留后端、补丁和 Web 文件，按下表补齐 npm `files`。

| 根目录文件 | 用途 | 随 npm 分发 |
| --- | --- | --- |
| `package.json` | 包名、版本、入口、`dsh.bundle.patch`、发布清单 | 是 |
| `index.js`、`cordis.patch.yml` | Cordis 后端与组件注册 | 是 |
| `nsh.json` | `id`、`name`、`version`、`build`、`entry` | 是 |
| `tsconfig.json` | 继承 `nsh check .` 生成的 `.nsh/tsconfig.json` | 开发时使用 |
| `index.nsh.tsx` | 默认导出激活函数，可导入 `client/` 下的组件 | 开发时使用 |
| `root.pub` | 本次签发用的根公钥，单行 Base64 | 是 |
| `index.nshpkg` | 由 NSH 签名的扩展，最大 8 MiB | 是 |
| `client/index.js` | 可选的 DSH Web 入口 | 按需 |

NSH 从入口目录查找 `tsconfig.json`，两个配置和入口均放根目录。ID 使用自有反向域名，至少两段，最多 200 字符。每段以小写字母开头，可含小写字母、数字和短横线。宿主保留 `dev.dshnsh.*`。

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

默认导出为 `nsh.json` 的 ID 注册一次 `api.onEnabled`，返回清理函数。设备就绪、授权匹配且后端启用时，宿主执行同步回调。禁用、断开、换机或后端重启时逆序清理，重新就绪后再挂载。

- `ctx.packageName` 来自已授权包。`ctx.ui` 提供[控件](../packages/extensions/ui.d.ts)，`ctx.store` 读取会话、设备、语言并显示提示。
- `ctx.effect(start)` 立即执行并托管返回的取消函数。注册和订阅可提前释放，回调也可返回清理函数。
- `ctx.request<T>(action, args)` 沿用当前设备管理 RPC 权限，拒绝失效上下文的结果。异步写回前核对草稿或会话归属。
- NSH 0.11.1 扩展包不支持 `rust/root`。独立后端使用 Cordis。调用宿主已编译的原生模块时，用 `--app ../dsh-nsh` 替换打包参数 `--host dev.dshnsh.app --api 1.0`。

## 依赖与服务

[客户端宿主](../client/inject/cordis.ts)使用 `@deepseek-ai/cordis` 4.3.0。通过 `api.onEnabled(id, { inject, apply })` 为整个扩展追加依赖。宿主自动要求本包后端启用，并核对逐设备授权、包名、ID 和根公钥。若整个 App 插件依赖 Bot，在 `activate` 内改用 `return registerBotTools(api, "org.example.dsh.greeting")`。

```tsx
export function registerBotTools(api: DshNshAPI, id: string) {
  return api.onEnabled(id, {
    inject: { plugins: ["ds-bot"], services: ["bot"] },
    apply(ctx) {
      const { Badge } = ctx.ui;
      ctx.slots.register({ name: "conversation.input.right", id }, () => (
        <Badge label={String(ctx.bot.sessionIds().length)} />
      ));
    },
  });
}
```

- `inject.plugins` 填 DSH 包名。用 `{ name, components }` 指定包内组件的 `rowId`，所有组件都要启用且处于 `active`。
- `inject.services` 填当前设备和进程中的客户端服务名。宿主等待全部依赖就绪，用 `ctx.bot` 或 `ctx.services.bot` 取值。切换设备或后端进程会重建上下文。
- `ctx.inject` 只控制回调内的注册。依赖失效时清理这一组，恢复后重新执行。数组写法等价于 `{ services: [...] }`。
- `ctx.provide(name, value)` 发布服务，返回的函数可提前撤回服务。自定义名称以字母开头，可含数字、点、短横线和下划线。用 TypeScript 模块扩充为 `@dsh-nsh/extensions` 的 `Services` 声明类型。

[Bot](../plugins/builtin/bot/apply.ts) 仅在 App 提供 `bot.sessionIds(): string[]`。[语音](../plugins/builtin/speech/apply.ts) 独立加载语音输入与朗读。朗读包启用后，`speech.canPlay(): boolean` 反映实际播放能力。若仅部分功能依赖服务，在普通 `onEnabled` 回调中调用 `registerOptionalTools(ctx)`。

```tsx
export function registerOptionalTools(ctx: import("@dsh-nsh/extensions").ExtensionContext) {
  ctx.inject(["speech"], child => {
    const { Badge } = child.ui;
    child.slots.register({ name: "conversation.input.right", id: "speech-status" }, () => (
      <Badge label={child.speech.canPlay() ? "Audio ready" : "Audio unavailable"} />
    ));
  });
  ctx.inject({ plugins: [{
    name: "@deepseek-ai/dsh-experimental-forge-bundle",
    components: ["worktree", "worktree-ui"],
  }] }, child => {
    child.provide("org.example.workspace", { current: () => child.store.deviceScope() });
  });
}
```

## 签名与打包

社区插件可自行签名。首次在插件根目录运行，密钥目录须在仓库外。

```sh
mkdir ../greeting-keys
nsh keygen ../greeting-keys/root
nsh keygen ../greeting-keys/release
nsh certify --root ../greeting-keys/root.secret --key ../greeting-keys/release.pub --apps org.example.dsh.greeting --days 365 -o ../greeting-keys/release.cert
cp ../greeting-keys/root.pub ./root.pub
```

离线保管根私钥。每次发布递增 `nsh.json` 的整数 `build`，同步两份清单的版本。`nsh publish` 将签名产物写入本地。

```sh
nsh check .
nsh publish . --extension --host dev.dshnsh.app --api 1.0 --key ../greeting-keys/release.secret --cert ../greeting-keys/release.cert -o index.nshpkg
nsh verify index.nshpkg --root root.pub
bun pm pack --dry-run
```

核对 ID、宿主、API、版本、构建号与 npm 文件清单。所有 `.secret` 留在包外，再按原 npm 流程发布。

## 本机安装

使用支持扩展的打包版宿主，核对资源 `nsh/app.json` 中的 ID 为 `dev.dshnsh.app`。单入口 `nsh build` 使用临时 ID，开发服务器另有加载流程。

1. 在插件管理页安装 npm 包，已有插件选「安装本机扩展」。宿主只读当前 profile 的直接依赖。配对设备通过 DSH NSH 管理 RPC 接收，直连官方 DSH gateway 缺少该接口。
2. 每台接收设备核对包名、签名 ID、SHA-256 根指纹和认证状态。「信任并安装」允许扩展在本机共享 VM 中访问宿主数据和权限。取消仅保留后端。
3. 在 App 新会话点击 Hello 查看通知，在 TUI 侧栏查看 Greeting。禁用再启用，核对两个入口随之消失和恢复。
4. 更新沿用 ID、包名和根，递增 `build`。换根、改绑或停用发布者时，选「卸载本机扩展并撤销信任」再重启以清空已载入模块。新绑定需重新确认。

| 现象 | 核对项 |
| --- | --- |
| 插件只有后端 | 检查 profile 直接依赖、发布清单、`nsh.json`、`root.pub`、`index.nshpkg`、设备管理 RPC 和客户端宿主版本。 |
| 认证签名无法安装 | 检查客户端版本是否包含该登记、证书有效期、撤销记录和发布公钥，确认本机旧授权已撤销。 |
| 更新被拒绝 | 比较已安装的 build，检查 `nsh --version`、宿主 `dev.dshnsh.app` 和 API `1.0`，再运行 `nsh verify index.nshpkg --root root.pub`。 |
| 挂载点没有出现 | 核对 `packageName`、ID、后端启用状态和入口触发条件，检查 keyed 的键或 chain 的 select 返回值。 |

## 开发者认证

认证标表示 DSH NSH 已核验开发者、npm 包、扩展 ID 与发布公钥的绑定。认证可选，用户仍须逐设备授权。开发者可在证书范围和有效期内自行签名。

### 申请 PR

按 [PR 模板](../.github/PULL_REQUEST_TEMPLATE/verification.md) 申请，可在比较页 URL 加 `template=verification.md`。在 `plugins/verified/<小写 GitHub 账号或组织名>/` 仅提交两份公开文件。

1. `release.pub` 为 `nsh keygen` 生成的发布公钥。附上能通过 npm 维护者身份和源码仓库独立核验的公钥链接。
2. `developer.json` 的 `name` 为显示名，`plugins[].name` 为 npm 包名。附上仓库、npm 版本、提交和控制权证明。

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

新增插件时追加到 `plugins`。CI 显示 `Awaiting maintainer review` 表示待审核，原证书只覆盖已批准 ID。

### 维护者审核与签发

1. 检查 PR 文件范围，独立核对 GitHub 账号、仓库、npm 包和 ID 控制权，以及发布公钥指纹、提交和撤销记录。在 PR 记录审核人和结论。
2. 合并获批材料。核对宿主 `nsh.json` 的 `extensions.roots[0]` 与离线根公钥一致。在离线机上用已审核公钥签发 365 天证书。每个精确 ID 单列一个 `--apps`。根私钥留在离线介质。

```sh
nsh certify --root /offline/project-root.secret --key plugins/verified/alice/release.pub --apps org.example.dsh.greeting --days 365 -o plugins/verified/alice/release.cert
```

3. 将 `release.cert` 带回维护工作树，在根目录运行检查。提交证书和生成的 [verified.json](../plugins/verified/verified.json)，关联申请 PR。另一名维护者复核范围、包名、密钥和有效期。名单随宿主发布。

```sh
bun scripts/check-verified.ts --write
bun scripts/check-verified.ts
git diff -- plugins/verified
```

### 使用认证证书及撤销

- **发布** 用获批版本的 `release.cert` 作为 `--cert`，把该版宿主 `nsh.json` 的 `extensions.roots[0]` 原样写入插件 `root.pub`。沿用发布私钥打包并验签，安装到含登记记录的宿主。从社区根切换到项目根时先撤销旧绑定、重启并重新授权。
- **续签或增加 ID** 复核并移出旧证书，为全部有效 ID 重签，更新证书和名单。开发者重新打包，NSH 验签时检查有效期。
- **撤销** 将完整发布公钥加入 [revoked.json](../plugins/verified/revoked.json)，重新生成并提交名单。宿主更新后拒绝该密钥签名的所有插件，包括社区签名。用户可立即撤销本机信任。
- **换钥** 撤销旧公钥，提交新公钥和证明。维护者移出旧证书，重新审核、签发并更新名单。

## 内置扩展

在 `plugins/builtin/<插件>/meta.ts` 导出 `metadata`，包含稳定的 `id`、排序值 `order` 和 DSH 包元数据 `packages`。客户端共用一个 [apply.ts](../plugins/builtin/sidechat/apply.ts) 入口。以[旁问](../plugins/builtin/sidechat/meta.ts)为例，`/btw`、App 标签页和 TUI 侧栏随主机插件一起启停。

```ts
import type { ExtensionContext } from "../../../client/inject/extension-context";
import { sidechatCommand } from "./meta";
import { sidechatAppPlugin } from "./app";
import { sidechatTuiPlugin } from "./tui";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-sidechat"] };

export function apply(ctx: ExtensionContext) {
  ctx.commands.register(sidechatCommand);
  ctx.app.register(sidechatAppPlugin);
  ctx.tui.register(sidechatTuiPlugin);
}
```

| `policy` | 启动条件 | 本机开关 |
| --- | --- | --- |
| `required` | 宿主必备，仍须满足 `inject`。撤回常驻，Bot 等待 `ds-bot`。 | 无 |
| `managed` | `inject.plugins` 至少声明一个包，跟随 DSH 启停。 | 无 |
| `enabled` | 默认启用，等待依赖。 | 可关闭 |
| `disabled` | 本机启用后等待依赖。 | 可开启 |

DSH 开关只管理后端。本机选择按扩展 ID 保存。有后端包时在插件操作菜单切换，纯客户端扩展填 `packages: []`，在 App 的插件筛选菜单或终端的插件列表切换。使用 `ctx.inject` 分别挂载可选功能，参见 [Forge](../plugins/builtin/forge/apply.ts)。

`app/` 和 `tui/` 目录决定各端收录的插件。状态与 RPC 放在 `shared/`，Rust 实现放在各插件的 `server/`，按需接入[启动钩子](../server/src/inject/registry.rs)或[服务表](../server/src/service/extensions.rs)。

双端插件从 `./app` 或其子目录具名导入 App 组件，单独调用 `ctx.app.register(组件)` 或 `ctx.actions.register(动作)`。运行 `bun scripts/builtins.ts` 生成[客户端清单](../client/registry/)并随代码提交。生成器从终端入口移除这些导入和注册，保留共享命令、服务和清理函数。

## App 与终端

在 `onEnabled` 内同步注册两端，共享 `meta` 和业务状态。`meta.id` 标识适配器，`meta.packageName` 匹配 npm 包名。标题和描述提供中英文。宿主检查安装、启用、可用性与 `requiredRows` 指定的 Cordis 组件。`desktopOnly` 限制图形入口。以下示例注册编辑器按钮和侧栏页面。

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

将名称加入 `mountPoints` 并提供对应字段。会话行和标题共用 `sessionBadge`，按 `header` 区分。`t` 参数依次为中文、英文。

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

`tui.side-panel` 的 `panelSlot` 提供侧栏，使用 `plugin:` 前缀的 id，num 为插入顺序，commands 中写去掉斜杠的命令。create(store, visible) 返回 pending、submit、render 三个函数。按 visible() 控制轮询，render(surface) 可使用 width()、rows()、scroll(by)、hint(read) 和 panel.bind(handler)。终端的 surface.t 参数顺序是英文、中文。参见[双端示例](../examples/extension/index.nsh.tsx)。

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

需要自绘终端弹层时，用 `ctx.terminal.overlay` 替换上例的 `ctx.tui.register`。保留同名命令，弹层名须唯一并以 `plugin:` 开头。`rows()` 返回可用行数。`ctx.terminal.register` 为终端编辑器提供动作，`beforeSend` 在发送前运行。

```tsx
ctx.terminal.overlay("plugin:notes", p => (
  <Button label={p.rows() < 8 ? "Close" : "Close notes"} onPress={p.onClose} />
));
ctx.terminal.register({
  terminal(store, editor) {
    return {
      active: () => false,
      cancel() {},
      render: () => <Button label="Note" disabled={editor.blocked()}
        onPress={() => editor.change(editor.value() + " #note")} />,
    };
  },
});
```

### 编辑器、消息与队列

```tsx
ctx.actions.register({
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

用 `watch(store)` 订阅设备状态，NSH `cleanup` 清理订阅，`beforeSend()` 收起临时界面。异步写回前核对编辑器 `owner()`。`active()` 表示占用交互，`cancel()` 放弃输入。`message` 的 `item` 是访问器，`button()` 提供按钮样式。`pending` 仅用于可操作的排队消息。

## DSH 原生槽位参考

在 `onEnabled` 内加入公共代码和任意行的注册示例。标签仅定位挂载点，替换编辑器、审批、导航或文件预览时需实现相应交互。注册返回的函数可提前卸载。

```tsx
const add = ctx.slots.register;
const { Badge } = ctx.ui;
const Mark = () => <Badge label="Demo" />;
const Wrap: import("@dsh-nsh/extensions").SlotComponent = p => <>{p.children}<Mark /></>;
const Match: import("@dsh-nsh/extensions").SlotComponent = p => <Badge label={String(p.matched)} />;
```

组件可读 `p.store`、`p.Slot`、`p.sessionId` 和第一列的附加字段。会话行使用该行 ID，其他位置默认跟随活动会话。`root` 作用于应用，`session` 和 `session-maybe` 沿用上游声明。草稿、欢迎区或未打开会话时可能缺 ID，写入前先检查。将 `key` 换成目标包名、设备、行类型或工具名。

- `single` 使用一个组件。`keyed` 为每个键选一个组件。缺少匹配时显示原有内容。
- `list` 要求唯一的 `id`，按 `order` 升序展示。`hoc` 同样要求 `id`，按 `order` 从外到内包裹，未指定键的包装器匹配所有键。
- `priority` 默认为 0，较小的值优先。同一位置同一优先级重复声明会报错。`chain` 依次运行 `select`，首个非空值成为 `matched`，返回 `null` 或 `undefined` 继续尝试。
- `inject: p => ({ ... })` 计算附加字段。`ctx.slots.inject(name, start)` 在声明出现时启动并在消失时执行返回的清理函数。`registerFactory` 使用带 `scope` 的选项，`factory(name)?.component` 读取工厂组件。自定义子槽由父注册的 `children` 声明，父组件中用 `<p.Slot store={p.store} name="org.example.child" owner={{ value: 1 }} />` 渲染。

以下入口使用 NSH 页面数据。请将 Web 的 React hooks 和 Store seats 改写为 NSH 信号和上下文。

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

在宿主根目录执行。`prepare` 校验 nsh-engine 0.11.1 crate 摘要，在 `.audit/nsh-engine` 应用[引擎补丁](../patches/nsh-engine-0.11.1.patch)，由根 Cargo.toml 引用。

```sh
bun install --frozen-lockfile
cargo fetch --locked
nsh check .
bun run test:extensions
bun scripts/test-extension-engine.ts
bun run build
```

桌面执行 `nsh package . --target windows -o dist/windows`，按平台替换为 `linux` 或 `macos`。终端用[打包脚本](../.github/scripts/tui/build.ts)保持相同应用 ID。TUI 启动器直接读取 bundle，补丁在入口执行前从内嵌 `nsh.json` 恢复配置。同一用户和数据目录的两端共享信任记录，已运行的另一端重启后读取新状态。

调整适配器合约后运行 `bun scripts/extension-types.ts` 重新生成发布类型。升级 NSH 时同步更新补丁及摘要，复测冷启动、热安装、试运行、撤销和回滚。参考 [NSH 扩展指南](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/website/zh-CN/docs/extensions.md) 和 [Android 宿主示例](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/crates/nsh-platform-android/tests/extensions/App.tsx)。
