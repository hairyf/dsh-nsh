# 开发 DSH NSH 扩展

同一 npm 包可同时提供 Cordis 后端、NSH App、TUI 和 Web 客户端。使用 NSH `0.11.1` 检查、签名与打包；[@dsh-nsh/extensions](../packages/extensions/index.d.ts) 仅提供 [MIT](../packages/extensions/LICENSE) 类型声明，运行时 API 由宿主注入。

[快速开始](#%E5%BF%AB%E9%80%9F%E5%BC%80%E5%A7%8B) · [依赖与服务](#%E4%BE%9D%E8%B5%96%E4%B8%8E%E6%9C%8D%E5%8A%A1) · [App 与终端](#app-%E4%B8%8E%E7%BB%88%E7%AB%AF) · [签名与安装](#%E7%AD%BE%E5%90%8D%E4%B8%8E%E5%AE%89%E8%A3%85) · [进阶与维护](#%E8%BF%9B%E9%98%B6%E4%B8%8E%E7%BB%B4%E6%8A%A4) · [160 槽位参考](#dsh-%E5%8E%9F%E7%94%9F%E6%A7%BD%E4%BD%8D%E5%8F%82%E8%80%83)

---

## 快速开始

在 `dsh-nsh` 上级目录复制[双端示例](../examples/extension)并校验：

```sh
cp -R dsh-nsh/examples/extension dsh-plugin-greeting && cd dsh-plugin-greeting
bun add -d @dsh-nsh/extensions@file:../dsh-nsh/packages/extensions
nsh --version && nsh check .
```

替换示例包名和 ID（已有插件合入 `nsh.json`、`tsconfig.json`、`index.nsh.tsx` 并补齐 `package.json` 的 `files`）：

```text
dsh-plugin-greeting/
├── package.json         # [npm 分发] 包名、版本、入口、dsh.bundle.patch、发布清单
├── index.js             # [npm 分发] Cordis 后端入口
├── cordis.patch.yml     # [npm 分发] Cordis 组件注册
├── nsh.json             # [npm 分发] id、name、version、build、entry
├── root.pub             # 默认布局的签发根公钥（单行 Base64）
├── index.nshpkg         # 默认布局的 NSH 签名扩展包（最大 8 MiB）
├── tsconfig.json        # [仅开发]   继承 nsh check . 生成的 .nsh/tsconfig.json
├── index.nsh.tsx        # [仅开发]   默认导出激活函数，可导入 client/ 下组件
└── client/
    └── index.js         # [按需分发] 可选的 DSH Web 入口
```

* **路径与 ID**：配置与入口均放根目录（NSH 从入口目录查找 `tsconfig.json`）。ID 为反向域名（≥2 段、≤200 字符，每段 `[a-z][a-z0-9-]*`），`dev.dshnsh.*` 归宿主保留。
* **生命周期**：默认导出对 `nsh.json` 的 ID 注册一次 `api.onEnabled` 并返回清理函数。设备就绪、授权匹配且后端启用时同步执行；禁用/断开/换机/重启时逆序清理，就绪后再挂载。
* **核心 API**：`ctx.packageName`（已授权包名）、`ctx.ui`（[控件](../packages/extensions/ui.d.ts)）、`ctx.store`（会话/设备/语言/提示）、`ctx.effect(start)`（立即执行并托管取消函数）、`ctx.request<T>(action, args)`（沿用设备管理 RPC，拒绝失效上下文结果，异步写回前核对归属）。
* **插件请求**：`ctx.request<T>("/api/example/status")`、`ctx.request<T>("/example/status")` 分别请求当前 DSH 上同名路由，路径按 Host 实际注册填写，`api/` 也可省略开头的斜杠。默认 GET，`query` 追加查询参数，数组生成重复键。传 `body` 或直接传普通字段默认 POST。`method` 可指定 GET、HEAD、POST、PUT、PATCH、DELETE、OPTIONS。对象按 JSON 发送，字符串按原文发送，`headers` 支持 Accept、Content-Type、Accept-Language。会话由宿主维护。成功返回解析后的 JSON、文本、空响应 `null` 或图片 `{dataUrl}`，非 2xx 抛出带 `status`、`body` 和可选 `code` 的 `PluginHttpError`。
* **原生限制**：NSH `0.11.1` 不支持 `rust/root`，独立后端用 Cordis；调用宿主已编译原生模块时，打包用 `--app ../dsh-nsh` 替换 `--host dev.dshnsh.app --api 1.0`。

```tsx
// index.nsh.tsx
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

---

## 依赖与服务

内置插件和已授权的外部插件都使用 `@dsh-nsh/extensions` 的 `ExtensionContext`。App、TUI 共用当前设备的 Cordis 生命周期。`ctx.effect(start)` 立即执行一次，`start` 可返回清理函数。依赖失效、停用、撤权、换机或 DSH 进程重启时，宿主逆序注销该作用域的入口、监听器和服务。异步回调在提交前检查 `ctx.isActive()`，涉及会话时同时核对会话 ID 与 `ctx.store.draftGeneration()`。`@dsh-nsh/extensions/activation` 提供 `isPluginInstalled(store, packageName, rowId?)` 与 `isAdapterActive(store, meta)`，可检查 DSH 组件及依赖状态。

`ctx.on("message/before-send", fn)` 在创建会话、申请请求号和上传之前同步执行，按注册顺序传递新文本或投递方式。返回 `false` 可取消，抛错会终止本次发送并保留草稿。问卷答复走独立通路。相同草稿在回执不明时重用已处理的请求。`message/sent` 在提示送达或服务端回显后触发一次，携带原会话及请求 ID。`session/changed`、`model/changed` 和 `dispose` 分别通知会话、模型和作用域变化。所有订阅都返回注销函数。

`slots` 和 `modelDirectories` 可以像 DSH 一样一起注入。`directoryFor(sessionId)` 绑定前台会话，草稿传 `null`。`store.getSnapshot()` 返回当前选择、模型组与加载状态，`store.subscribe(fn)` 监听变化，`load()` 读取目录，`refreshCatalog()` 强制刷新。`await directory.select({ provider, model, reasoningEffort })` 复用宿主的模型选择并返回 `{ ok, ... }`。切换会话请重新获取目录。插件通过自有 DSH 接口完成模型切换后，可用 `ctx.store.modelSelected(sessionId, provider, model)` 同步结果。模型菜单的 `openPane({ key, title })`、`locked`、`dismiss()`、`reportFailure(message)` 来自模型槽位的属性。

插件实现 `models()`、`saveModels(models)`、`refreshModels()` 和 `modelsBusy()` 后，宿主通用模型列表可直接读写与刷新。将仅供展示的条目标记为 `readOnly: true`，列表会移除该行的编辑和启停控件。仅供参考的目录条目同时设置 `enabled: false`，保存时只处理主机可写的模型。`providers.refresh()` 刷新当前设备目录。`ctx.ui` 提供原生 `Field`、`Choice`、`Note`、`Actions`。`ctx.store.extensions.settings()` 提供当前生效的公开设置，写入前应获得用户确认。

[客户端宿主](../client/inject/cordis.ts)基于 `@deepseek-ai/cordis` `4.3.0`，自动要求本包后端启用并核对逐设备授权、包名、ID 与根公钥。

* **全局 / 局部依赖**：全局用 `api.onEnabled(id, { inject, apply })`；局部用 `ctx.inject(deps, child => ...)`（数组等价 `{ services: [...] }`，依赖失效仅清理该组，恢复后重执行）。
* **声明与读取**：`inject.plugins` 填包名或 `{ name, components }`（指定组件 `rowId` 须全部启用且 `active`）；`inject.services` 填服务名，就绪后通过 `ctx.<name>` 或 `ctx.services.<name>` 读取（换设备/进程重建上下文）。
* **发布与内置服务**：`ctx.provide(name, value)` 发布服务并返回撤回函数（名称 `[a-zA-Z][a-zA-Z0-9._-]*`，通过模块扩充 `@dsh-nsh/extensions` 的 `Services` 声明类型）。内置 [Bot](../plugins/builtin/bot/apply.ts)（仅 App）提供 `bot.sessionIds()`；[语音](../plugins/builtin/speech/apply.ts)启用朗读包后提供 `speech.canPlay()`。
* **提供商**：`ctx.inject(["providers"], c => { ... })` 内用 `await c.providers.list({ capability: "realtime" })` 查询提供商，用 `await c.providers.models({ provider: "google", capability: "chat", enabled: true })` 查询已启用模型。`configured` 未知时为 `undefined`，凭据由后端读取。用 `openSettings?.(c.providers.destination("google"))` 直达配置。
* **注册提供商**：在 `settings.models.provider-card` 使用 `key` 指定提供商 ID，传入 `provider` 元数据将条目纳入搜索、计数和服务目录。`name` 为显示名，`icon` 指定品牌 ID，`logo` 提供自定义图片，`configured()`、`capabilities` 和 `models()` 公开可用状态。`enabled()` 的已保存值优先，未设置时用 `defaultEnabled`（默认关闭），同时提供 `enabled` 和 `setEnabled` 时，由插件持久化并更新响应式值。仅提供读取函数时，开关由插件自行管理。省略这两个函数时，App 与 TUI 按设备、配置、包名和提供商 ID 在本机保存开关状态。ID 与 DSH 保持一致，非空且区分大小写，可含点号。已保存的配置和已绑定账号优先。同 ID 的未配置预设可由扩展接管，卸载后恢复。多个扩展同时注册同一 ID 时，保留首个有效注册。包和组件的启停仍由 DSH 配置控制。相同 `key` 的 `settings.models.provider-detail` 渲染详情。

```tsx
import type { DshNshAPI, ExtensionContext } from "@dsh-nsh/extensions";

// 全局依赖：在 activate 内直接 return registerBotTools(api, id)
export const registerBotTools = (api: DshNshAPI, id: string) =>
  api.onEnabled(id, {
    inject: { plugins: ["ds-bot"], services: ["bot"] },
    apply: (ctx) => {
      const { Badge } = ctx.ui;
      ctx.slots.register({ name: "conversation.input.right", id }, () => (
        <Badge label={String(ctx.bot.sessionIds().length)} />
      ));
    },
  });

// 局部依赖：在 onEnabled 回调内调用
export function registerOptionalTools(ctx: ExtensionContext) {
  ctx.on("message/before-send", ({ text }) => {
    if (text.startsWith("[draft]")) return false;
    if (text.startsWith("[queue] ")) return { text: text.slice(8), mode: "queue" };
  });
  ctx.on("message/sent", ({ requestId }) => ctx.store.showNotice("Sent", requestId));
  ctx.inject(["slots", "modelDirectories", "providers"], child => {
    const directory = child.modelDirectories.directoryFor(child.store.activeSessionId());
    const update = () => directory.store.getSnapshot().current;
    const unsubscribe = directory.store.subscribe(update);
    child.on("session/changed", unsubscribe);
    child.slots.register({ name: "conversation.input.right", id: "refresh-models" }, () => (
      <child.ui.Button label="Refresh models" onPress={() => void child.providers.refresh()} />
    ));
  });
  ctx.inject(["speech"], (c) =>
    c.slots.register({ name: "conversation.input.right", id: "speech-status" }, () => (
      <c.ui.Badge label={c.speech.canPlay() ? "Audio ready" : "Audio unavailable"} />
    )));
  ctx.inject(
    { plugins: [{ name: "@deepseek-ai/dsh-experimental-forge-bundle", components: ["worktree", "worktree-ui"] }] },
    (c) => c.provide("org.example.workspace", { current: () => c.store.deviceScope() }),
  );
}

// enabled 读取插件的响应式已保存值，首次未保存时返回 undefined。
export function registerProvider(ctx: ExtensionContext, enabled: () => boolean | undefined, update: (value: boolean) => void) {
  const key = "example";
  ctx.slots.register({
    name: "settings.models.provider-card", key,
    provider: {
      name: "Example", description: "Example account", defaultEnabled: true, enabled,
      models: () => [{ id: "chat", name: "Chat", capability: "chat", enabled: true }],
      async saveModels(models) { await ctx.request("/example/models", { method: "PUT", body: models }); },
      async refreshModels() { await ctx.request("/example/models", { method: "GET" }); },
      modelsBusy: () => false,
      async setEnabled(value) {
        await ctx.request("/example/preferences", { method: "POST", body: { enabled: value } });
        update(value);
      },
    },
  }, p => <ctx.ui.Badge label={p.provider?.enabled ? "On" : "Off"} />);
  ctx.slots.register({ name: "settings.models.provider-detail", key }, p => (
    <ctx.ui.Button label="Refresh" onPress={async () => {
      const status = await ctx.request<{ enabled: boolean }>("/example/status");
      update(status.enabled);
      p.refresh?.();
    }} />
  ));
}
```

---

## App 与终端

在 `onEnabled` 内同步注册双端，共享 `meta`（`id`、`packageName`、中英文 `title`/`description`，可选 `requiredRows`、`desktopOnly`）。完整类型见 [AppPluginAdapter](../packages/extensions/adapters.d.ts)。

* **App 注册**（`ctx.app.register`）：将挂载点名加入 `mountPoints` 并提供对应字段；`t(zh, en)` 顺序为**中、英**。通知适配器支持 `notificationOptions`、`notificationFilter(store)`；模式插件在 `notifications.subscribe` 发事件并用 NSH `cleanup` 清理。
* **TUI 与命令**：`tui.side-panel` 的 `panelSlot` 用 `plugin:` 前缀 `id`、`num` 排序、无斜杠 `commands`（`create(store, visible)` 返 `{ pending, submit, render }`，**`surface.t(en, zh)` 顺序为英、中**，见[双端示例](../examples/extension/index.nsh.tsx)）。`overlay.id` 与命令 `overlay` 及 App `palette.kind` 一致；直转 DSH 命令用 `{ meta, name, usage }`；自绘弹层用 `ctx.terminal.overlay` 替换 `ctx.tui.register`，`ctx.terminal.register` 提供终端编辑器动作。
* **动作扩展**（`ctx.actions.register`）：支持 `composer`、`message`（`item` 为访问器、`button()` 供样式）、`pending`（仅可操作排队消息）；用 `watch(store)` 订阅、`cleanup` 清理、`beforeSend()` 收临时界面、异步写回前核对 `owner()`。
* **设置声明**（`ctx.settings.register`）将公开的开关、枚举或数值纳入设置建议。当前模型可读取标题、选项和当前值，请排除凭据及私密数据。宿主按包名隔离 `id`，用户确认后调用 `set`，保存失败请抛出异常。扩展停用或切换设备时自动注销。

```tsx
const meta = {
  id: "org.example.notes", packageName: ctx.packageName, icon: "puzzle",
  title: { zh: "笔记", en: "Notes" }, description: { zh: "会话笔记", en: "Session notes" },
} as const;
const { Badge, Button } = ctx.ui;
const show = () => ctx.store.showNotice("Notes", ctx.store.activeSessionId() ?? "Draft");

let pinned = false;
ctx.settings.register({
  id: "pin", kind: "switch", title: "置顶笔记",
  get: () => pinned, set: (value) => { pinned = value; },
});

ctx.app.register({
  meta, mountPoints: ["app.composer.end", "app.sidebar"],
  composerEnd: ({ Trigger }) => <Trigger testID="notes" label="Notes" onPress={show} />,
  sidebarItem: (t) => ({ id: meta.id, icon: "puzzle", page: "plugin:notes", label: t("笔记", "Notes") }),
  sidebarPage: { page: "plugin:notes", render: (p) => <Button label={p.compact ? "Back" : "Back to chat"} onPress={() => p.navigate("chats")} /> },
});
ctx.commands.register({ meta, name: "notes", overlay: "plugin:notes", start() {} });
ctx.tui.register({
  meta, mountPoints: [],
  overlay: { id: "plugin:notes", drafts: true, choices: (_, close) => [{ label: "Show notes", run: () => { show(); close(); } }] },
});
ctx.actions.register({
  composer: (_, ed) => ({ active: () => false, width: () => 32, cancel() {}, render: () => <Button label="+" disabled={ed.blocked()} onPress={() => ed.change(ed.value() + " #note")} /> }),
  message: (_, item) => ({ active: () => false, render: () => <Badge label={String(item().turn)} />, menu: (A) => <A icon="puzzle" label="Notes" run={show} /> }),
  pending: (_, prompt) => <Badge label={prompt().failed ? "Retry" : "Queued"} />,
});
```

<details> <summary>展开：App 注册表（15 个挂载点速查）</summary>

| 挂载点 | 字段与要点 |
| --- | --- |
| `app.palette` | `palette: { kind, loading, rows(s, close) }` — 支持 `keywords`/`note`/`checked`/`disabled`，配合命令。 |
| `app.session.leading` / `header` | 共用 `sessionBadge(p)`（按 `header` 区分）；leading 读 `session` 快照（内置/归档优先），header 时快照可缺省。 |
| `app.session.hover` | `sessionHover(s, item) => { icon, label, note } \| null` — 悬停只读摘要。 |
| `app.composer.status` | `composerStatus(store, openPanel)` 返回 `{ icon, label, value?, onPress }` 或 `null`。状态行统一处理窄屏与更多菜单，`openPanel("progress")` 打开会话进度。 |
| `app.composer.end` / `dock` | `composerEnd: ({ Trigger }) => ...`（右侧入口，继承宽度/无障碍）；`composerDock`（工具行下方）。 |
| `app.mode` | `mode: ({ Frame }) => ...` — 提供 `ModeLayout` 状态；按 `scope` 存草稿，`suspended()` 收弹层，`modeSessionIds` 隔离会话，`notifications.accepts`/`subscribe` 分发通知。 |
| `app.settings` | `settings: t => [{ id, title, icon, detail, keywords, render }]` — `select(id)` 组内导航，`openSettings?.(目标)` 支持 `providers`、`provider:提供商ID`、`plugin:示例:页面`、`configuration:包名`，`navigate?.(page)` 打开宿主页面，`settingsGroupTitle` 覆写组标题。 |
| `app.configuration` | `configuration: { render }` — `visible` 控入口；仅必配项提供 `configured`（离线/权限未知返 `undefined`）。 |
| `app.launcher` | `launcherItem: t => ({ id, tab, icon, label })` — `tab` 与 `workspaceSlot.tab` 一致。 |
| `app.library` | `library: { page: "connectors", section, itemExtras }` — 首分区收 `actions`，按 `single`/`narrow` 响应布局。 |
| `app.workspace.tab` | `workspaceSlot: { tab, commands, display, render }` — 按 `tab`+实例键挂载；`active()` 控后台，`resources` 供概览。 |
| `app.workspace.provider` | `workspaceProvider: { create(s, navigate, openCreator) }` — 取首个活动方；实现 `isProject`/`connected`/`busy`/`reveal`/`reconnect`/`disconnect`/`initInstructions`/`Controls`/`dispose`，可选 `localSources`/`Creator`/`OverviewSection`/`sessionNotice`。 |
| `app.sidebar` | `sidebarItem` + `sidebarPage` — 同 `plugin:` 前缀 `page`，`visible(store)` 控显隐，`order` 升序。 |
| `app.preview.overlay` | `previewOverlay: { key, render }` — 预览含同键图层时挂载，收 `data`/`width`/`height`/`frameRate`，忽略指针事件。 |

</details>

---

## 签名与安装

### 在 npm 包中声明扩展

保留包根目录的 `nsh.json`。如需把签名包放在 `lib/` 等子目录，可在 `package.json` 中声明相对路径。将示例中的 `root` 替换为签发根公钥的单行 Base64 值，将 `nsh.json` 和声明指向的文件加入 npm 的 `files`。

```json
{
  "dshNsh": {
    "id": "org.example.dsh.greeting",
    "extension": "./lib/index.nshpkg",
    "root": "<Base64 根公钥>"
  }
}
```

同一对象也可以放在 `dsh` 的 `nsh` 字段，宿主兼容字面键 `"dsh.nsh"`。多个声明必须一致。`id` 须与根目录 `nsh.json` 和签名包一致。`extension` 从 `./` 开始，以 `.nshpkg` 结尾，路径中每级均需为包内真实目录或文件。声明无效时拒绝加载。没有任何声明时沿用包根目录的 `index.nshpkg` 和 `root.pub`。

### 生成签名包

密钥放仓库外、离线保管根私钥。每次发布递增 `nsh.json` 的整数 `build` 并同步两份清单版本，确保 `.secret` 不入包：

```sh
# 首次生成密钥与证书
mkdir ../greeting-keys && nsh keygen ../greeting-keys/root && nsh keygen ../greeting-keys/release
nsh certify --root ../greeting-keys/root.secret --key ../greeting-keys/release.pub --apps org.example.dsh.greeting --days 365 -o ../greeting-keys/release.cert
cp ../greeting-keys/root.pub ./root.pub

# 每次发布检查、打包、验签
nsh check .
nsh publish . --extension --host dev.dshnsh.app --api 1.0 --key ../greeting-keys/release.secret --cert ../greeting-keys/release.cert -o index.nshpkg
nsh verify index.nshpkg --root root.pub && bun pm pack --dry-run
```

采用声明布局时，先创建输出目录，将上面的发布和验签路径都换成声明中的路径。验签使用对应的根公钥文件，发布前检查打包清单。两种布局共用 NSH 签名、宿主 ID、API 兼容性和本机信任校验。

* **本机安装**：使用打包版宿主并核对 `nsh/app.json` 的 ID 为 `dev.dshnsh.app`（`nsh build` 用临时 ID）。在插件管理页安装或选「安装本机扩展」（仅读当前 profile 直接依赖；配对设备走管理 RPC，直连官方 gateway 无此接口）。
* **授权与更新**：每台设备核对包名、ID、SHA-256 根指纹与认证状态后「信任并安装」（取消仅留后端）。常规更新递增 `build`；换根/改绑/停用发布者须先「卸载本机扩展并撤销信任」并重启，新绑定重新确认。

<details> <summary>展开：常见排错表</summary>

| 现象 | 核对项 |
| --- | --- |
| 只有后端 | profile 直接依赖、发布清单、`nsh.json`、扩展声明或默认布局文件、设备管理 RPC、宿主版本 |
| 认证签名装不上 | 客户端是否含该登记、证书有效期、撤销记录、发布公钥、旧授权是否已撤销 |
| 更新被拒 | 已装 `build`、`nsh --version`、宿主 `dev.dshnsh.app` 与 API `1.0`、`nsh verify` |
| 挂载点未现 | `packageName`、ID、后端启用态、触发条件、`keyed` 键或 `chain` 的 `select` 返回值 |

</details>

---

## 进阶与维护

<details> <summary><b>开发者认证（申请、审核签发、撤销与换钥）</b></summary>

认证可选（用户仍须逐设备授权），核验开发者、npm 包、扩展 ID 与发布公钥绑定，有效期内可自签。

1. **申请 PR**：按 [PR 模板](../.github/PULL_REQUEST_TEMPLATE/verification.md)（URL 可加 `template=verification.md`）在 `plugins/verified/<小写 GitHub 名>/` 仅提交 `release.pub`（附独立核验链接）与 `developer.json`（含 `name`、`github`、`plugins[{ name, id, repository, proof }]`）。新增插件追加 `plugins`；CI 显示 `Awaiting maintainer review` 待审。
2. **审核与签发**：核对控制权、公钥指纹与撤销记录并合并；确认宿主 `nsh.json` 的 `extensions.roots[0]` 与离线根一致后离线签 365 天证书（每 ID 单列 `--apps`）：

   ```sh
   nsh certify --root /offline/project-root.secret --key plugins/verified/alice/release.pub --apps org.example.dsh.greeting --days 365 -o plugins/verified/alice/release.cert
   ```

   带回工作树运行 `bun scripts/check-verified.ts --write && bun scripts/check-verified.ts`，提交证书及 [verified.json](../plugins/verified/verified.json) 由另一维护者复核随宿主发布。
3. **发布 / 续签 / 撤销 / 换钥**：
   * **发布**：`--cert` 用获批 `release.cert`，将宿主 `extensions.roots[0]` 原样写入插件 `root.pub`（社区根切项目根须先撤销旧绑定并重启）。
   * **续签/增 ID**：移出旧证书，为全部有效 ID 重签并更新名单，开发者重打包。
   * **撤销/换钥**：完整公钥加入 [revoked.json](../plugins/verified/revoked.json) 并更新名单（宿主更新后拒签含社区签名）；换钥则撤销旧钥后重审签发。

</details>

<details> <summary><b>内置扩展开发（policy、目录约定与清单生成）</b></summary>

在 `plugins/builtin/<插件>/meta.ts` 导出 `metadata`（`id`/`order`/`packages`），客户端共用 `apply.ts`（如[旁问](../plugins/builtin/sidechat/apply.ts)）。`app/`、`tui/` 决定各端收录，`shared/` 放状态与 RPC，`server/` 放 Rust 实现并按需接[启动钩子](../server/src/inject/registry.rs)或[服务表](../server/src/service/extensions.rs)。

| `policy` | 启动条件 | 本机开关 |
| --- | --- | --- |
| `required` | 宿主必备，仍须满足 `inject`（撤回常驻，Bot 等 `ds-bot`） | 无 |
| `managed` | `inject.plugins` ≥1 个包，跟随 DSH 启停 | 无 |
| `enabled` / `disabled` | 默认启用 / 本机启用后等待依赖 | 可关闭 / 可开启 |

* DSH 开关仅管后端，本机选择按 ID 保存（纯客户端填 `packages: []`）。可选功能用 `ctx.inject`（见 [Forge](../plugins/builtin/forge/apply.ts)）。
* 双端插件从 `./app` 具名导入并单独调用 `ctx.app.register` / `ctx.actions.register`，运行 `bun scripts/builtins.ts` 生成[客户端清单](../client/registry/)提交（自动从终端剥离 App 注册）。

</details>

<details> <summary><b>宿主维护与构建</b></summary>

在宿主根目录执行（`prepare` 自动校验 `nsh-engine 0.11.1` 摘要并在 `.audit/nsh-engine` 应用[引擎补丁](../patches/nsh-engine-0.11.1.patch)）：

```sh
bun install --frozen-lockfile && cargo fetch --locked
nsh check . && bun run test:extensions && bun scripts/test-extension-engine.ts && bun run build
nsh package . --target windows -o dist/windows   # 或 linux / macos
```

* 终端用[打包脚本](../.github/scripts/tui/build.ts)保持同 ID（TUI 直读 bundle，补丁从内嵌 `nsh.json` 恢复配置）；同用户/数据目录双端共享信任记录，已运行端重启生效。
* 改适配器合约后运行 `bun scripts/extension-types.ts`；升级 NSH 同步更新补丁及摘要并复测冷启动/热安装/试运行/撤销/回滚。参考 [NSH 扩展指南](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/website/zh-CN/docs/extensions.md) · [Android 示例](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/crates/nsh-platform-android/tests/extensions/App.tsx)。

</details>

---

## DSH 原生槽位参考

```tsx
const add = ctx.slots.register;
const Mark = () => <ctx.ui.Badge label="Demo" />;
const Wrap: import("@dsh-nsh/extensions").SlotComponent = (p) => <>{p.children}<Mark /></>;
const Match: import("@dsh-nsh/extensions").SlotComponent = (p) => <ctx.ui.Badge label={String(p.matched)} />;
// single: add({ name }, Mark) | list: add({ name, id, order }, Mark) | keyed: add({ name, key }, Mark)
// hoc:    add({ name, id, order, key? }, Wrap) | chain: add({ name, select }, Match)
```

> **规则**：可读 `p.store`、`p.Slot`、`p.sessionId`（草稿/欢迎区可能缺 ID，写前核对）及附加字段；`priority` 默认 `0`（小者优先，同位同优先级报错）；支持 `inject: p => ({...})`、`ctx.slots.inject(name, start)`、`registerFactory`、父 `children` 子槽（`<p.Slot store={p.store} name="..." owner={...} />`）。Web hooks/Store seats 须改写为 NSH 信号与上下文。

<details> <summary><b>应用框架与菜单（12）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键或 select |
| --- | --- | --- |
| `app-cast.overlay` | keyed·root | 投屏层，读 `device`；`key: ctx.store.deviceScope()` |
| `contextMenu.content` / `icon` | keyed·root | 会话右键菜单内容/图标，读 `session`；`key: "session"` |
| `devtools.bottom.tab` | list·root | 诊断浮层打开时根页追加诊断内容 |
| `main` | keyed·root | 按页键接管对话页，读 `compact`；`key: "conversation"` |
| `main.conversation` | single·session-maybe | 接管对话页主体及详情布局，读 `compact` |
| `rightbar` / `rightbar.session` | single·root / session | 接管详情面板 / 会话详情内容（外层 `rightbar`），读 `details` |
| `shell.bottom` / `leading` | single·root | 主布局下方常驻区 / 主布局前全局区 |
| `shell.overlay` | list·root | 主布局后挂弹层，自行控 Sheet `open` |
| `shell.quota-notice` | chain·root | 配额提示；`select: p => p.store.engineReady() ? true : null` |

</details>

<details> <summary><b>插件管理（14）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `connectors.custom` | single·root | 连接器列表末尾自定义入口 |
| `plugins.add.actions` | list·root | 插件搜索栏手动安装前动作 |
| `plugins.bundle.activation` / `config` | keyed·root | 详情页按包名显启用信息 / 渲染配置，读 `bundle`；`key: "dsh-plugin-example"` |
| `plugins.bundle.settings` | list·root | 详情配置前设置行，按 `bundle.name` 过滤 |
| `plugins.detail.actions` / `badge` / `section` | list·root | 卡片操作区 / 名与版本旁标签 / 组件列表前说明，读 `bundle` |
| `plugins.item` / `tab` | list·root | 列表分组前条目 / 搜索工具行切换入口，读 `query` |
| `plugins.item.control` / `preview` | keyed·root | 卡片操作控件 / 标题行预览，按包名，读 `bundle`；`key: "dsh-plugin-example"` |
| `plugins.row.config` | keyed·root | 组件行配置，`key` 为 `row.rowId`，读 `row`/`bundle`；`key: "org-example-dsh-greeting"` |
| `plugins.library.page` | keyed·root | 扩展库标签页。通过 `library.tab` 声明入口和可选命令，键对应 `library.page`。通过 `library` 使用 `single()`、`narrow()`、`install`、`Sections` 与 `ItemExtras`。`key: "example"` |
| `plugins.section.detail` | keyed·root | 详情页专属分区，按包名，读 `bundle`；`key: "dsh-plugin-example"` |

</details>

<details> <summary><b>对话与欢迎页（25）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键或 select |
| --- | --- | --- |
| `conversation.approval.detail` | single·session | 独立审批卡，读 `request`（保留决策入口） |
| `conversation.composer` | chain·session | 按 `sessionId`/`compact` 选自定义编辑器；`select: p => p.sessionId ?? null` |
| `conversation.composer.bar` / `dock` | single·session-maybe / list·session | 替换控制栏（读 `embedded`）/ 控制栏下整行（`input.dock` 后） |
| `conversation.header` / `leading` | single·session-maybe / single·root | 替换标题栏（`compact`/`create()`）/ 操作按钮前控件 |
| `conversation.hero.agentPreset` | single·session-maybe | 空会话预设按钮，读 `preset`，调 `open()` |
| `conversation.hero.brand.mark` | single·root | 空会话欢迎区顶部，替换星形图标 |
| `conversation.hero.frame` / `headline` | hoc·root | 包裹欢迎区（`compact`）/ 包裹问候标题，渲染 `children` |
| `conversation.hero.options` | list·session | 问候标题下空会话选项（`sessionId` 可空） |
| `conversation.hero.workspace` / `directoryFlow` / `mark` | single·root / single·root / list·session | 工作区按钮（`title`/`open()`）/ 目录操作（`title`）/ 按钮前标记（`title`） |
| `conversation.plan-review.actions` | list·session | 计划模式审核操作，读 `goal` |
| `conversation.session` | single·session | 替换对话主体，读 `compact` |
| `conversation.session.header` | single·session | 标题栏外层（`compact`/`create`），优先于 `conversation.header` |
| `conversation.session.header.actions` / `utilities` | list·session | 标题栏右侧会话操作 / 会话操作后辅助按钮 |
| `conversation.session.header.corner` / `lineage` | single·session | 工具区末端角标（`details`）/ 父子会话关系（`parent`/`child`） |
| `conversation.session.header.views.actions` | list·root | 标题栏视图切换，读 `details` |
| `conversation.trajectory.images` | single·session | 轨迹每轮展开步骤前图片，读 `turn` |
| `conversation.user.text.node` | keyed·session | 用户消息文本正文，读 `item`/`text`；`key: "text"` |
| `conversation.view` | list·session | 标题栏与会话主体间视图，读 `compact` |

</details>

<details> <summary><b>消息与回复（14）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键或 select |
| --- | --- | --- |
| `conversation.chat.aside` / `flow` | single·session | 消息与编辑器间 / 替换消息列表，读 `compact`（`flow` 含 `sessionId`） |
| `conversation.chat.assistant-actions` / `user-actions` | list·session | 助手回复停流后 / 有正文或附件用户消息下方按钮，读 `item` |
| `conversation.chat.commandview` | keyed·session | 命令行按 `command.text` 首词匹配，读 `command`；`key: "/help"` |
| `conversation.chat.markdown.fence` | hoc·session | 包装助手 Markdown，`key` 取首围栏语言，读 `item`/`text` 返 `children`；`key: "ts"` |
| `conversation.chat.message.images` / `user.images` | single·session | 替换助手 / 用户附件区，读 `item.attachments` |
| `conversation.chat.node` | keyed·session | 按 `row.kind`（`user`/`assistant`/`tool`/`notice` 等）选整行渲染器，读 `row`；`key: "notice"` |
| `conversation.chat.reasoning.body` | single·session | 展开单条思考渲染 `text`，读 `item` |
| `conversation.chat.selection-actions` | list·session | 消息操作栏选区操作，读 `item` |
| `conversation.chat.text-interaction` | keyed·session | 消息操作栏按 `item.role` 匹配交互；`key: "assistant"` |
| `conversation.chat.turnTail` | list·session | 助手操作区末尾本轮摘要，读 `item.turn` |
| `conversation.chat.user.before` | chain·session | 附件与正文前显示匹配；`select: p => p.item?.text ?? null` |

</details>

<details> <summary><b>输入框与模型（15）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键或 select |
| --- | --- | --- |
| `conversation.input.activity` / `attachments` | single·session / session-maybe | 附件后草稿前状态区（`embedded`）/ 接管已选文件列表 |
| `conversation.input.dock` / `overlay` | list·session | 输入工具行下，可调 `openPanel` 打开面板/ 工具栏下弹层（可返 `Sheet`） |
| `conversation.input.left` / `right` | list·session | 权限按钮前短按钮 / 内置扩展动作前控件 |
| `conversation.input.model` / `label` / `teamIcon` | single·session | 整个模型选择器（`label`/`open()`）/ 内部触发（`model`/`label`）/ 团队图标（`model`） |
| `conversation.input.model.options` / `pane` | list·session / keyed·session | 模型浮层底部选项 / 自定义面板（`key: "model"`），读 `rows`/`close()` |
| `conversation.input.permission` / `plan` | single·session | 权限按钮（`label`/`open()`）/ 目标卡（查 `goal.active`） |
| `conversation.input.placeholder` | chain·session | 草稿与附件均空时提示；`select: p => p.placeholder ?? null` |
| `conversation.input.reference.icon` | keyed·session | 引用条图标（`browser`/`code`/`text`），读 `quote`；`key: "code"` |

</details>

<details> <summary><b>会话概览（8）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `conversation.session.panel.activity.icon` | keyed·session | 活动行图标（`subagents`/`jobs`），读 `activity`/`kind`；`key: "jobs"` |
| `conversation.session.panel.activity.item.actions` / `details` | keyed·session | 标题后动作 / 展开详情，读 `activity`/`kind`；`key: "subagents"` |
| `conversation.session.panel.activity.item.content` / `status` | keyed·session | 活动行标题（`activity.title`/`kind`）/ 替换状态（`activity.status`）；`key: "jobs"` |
| `conversation.session.panel.environment.row` / `section` | list·session | 概览环境信息行 / 追加概览分组，读 `details` |
| `conversation.session.panel.progress` | list·session | 会话进度分区。可用 `select` 在没有内容时返回 undefined，保留空状态。 |
| `conversation.session.panel.section.actions` | keyed·session | 分组标题动作，读 `kind`，调 `showAll()`；`key: "subagents"` |

</details>

<details> <summary><b>变更审查（8）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `deliverables.file.actions` / `review.file.actions` | list·session | 交付文件链接前（`file.path`）/ 变更文件头后（`file`/`path`）动作 |
| `forge.change-request.card.actions` / `changes.toolbar` | list·session | 变更面板工具栏前请求操作 / 变更工具栏前动作，读 `state` |
| `forge.changes.file.menu` | list·session | 变更文件标题下菜单，读 `file`/`path` |
| `forge.diff.comment.actions` / `line.annotation` | list·session / keyed·session | 行评论旁操作（`file`/`comment`）/ 差异标注（`file`/`annotation`，`key: "comment"` 或 `selection`） |
| `forge.review.conversation` | single·session | 变更面板末尾审核会话，读 `state`/`path` |

</details>

<details> <summary><b>设置与设备（23）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `settings.action` / `section` | list·root | 桌面侧栏动作（`select`/`close`）/ 设置目录与侧栏分区（`query`/`select`） |
| `settings.close` / `header` / `notice` | single·root | 替换返回（`close()`）/ 侧栏顶部标题（`close`）/ 通用设置顶部提示 |
| `settings.general.group` / `item` | list·root | 通用设置内置分组后追加分组 / 扩展分组后独立项 |
| `settings.general.group.{data,display,interaction,notifications,updates}.item` | list·root | 对应通用设置卡片内追加项（数据/显示/交互/通知/更新） |
| `settings.launcher` / `launcher.notifications` / `trigger` | single·root | 账户菜单设置前快捷入口 / 通知入口 / 设置总入口，用 `navigate` |
| `settings.models.footer` / `provider-card` | list·root / keyed·root | 提供商下方说明（`providerId`）/ 卡片底部内容（`provider`，`key: "deepseek"`） |
| `settings.models.provider-detail` | keyed·root | 扩展提供商详情（`provider`、`configured`、`compact`、`refresh()`、`close()`，`key: "example"`） |
| `settings.models.sign-in` / `onboarding` | single·root / list·root | 首次模型登录区（`back`/`other`）/ 登录前引导（`back`） |
| `settings.remoteConnection.content` / `extensions` | single·root / list·root | 移动设备管理远程账户卡 / SSH 卡后连接方式 |
| `settings.section.icon` | list·root | 桌面设置导航行图标前标记，读 `section` |

</details>

<details> <summary><b>侧栏与工作区（22）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `sidebar` / `brand.mark` / `brand.name` | single·root | 接管侧栏（`rail`/`navigate`）/ 品牌图标（`rail`）/ 品牌名 |
| `sidebar.chat.conversation` | single·session | 经典模式新会话按钮，调 `newChat()`，读 `rail` |
| `sidebar.footer.action` / `panellist` / `panellist.actions` / `panellist.trailing` | list·root | 页脚上方动作 / 面板列表 / 列表后动作 / 内容底部追加，读 `rail` |
| `sidebar.session.action` | hoc·root | 包裹会话右键菜单，读 `session`，渲染 `children` |
| `sidebar.session.row.{hover,leading,trailing}` | list·root | 会话行悬停/菜单 / 状态栏图标 / 标题后标记，读 `session` |
| `sidebar.settings` / `toggle.badge` | single·root | 设置触发内层（`navigate`）/ 标题栏侧栏控制区标记 |
| `sidebar.workspaces` / `directoryFlow` / `header.action` | single·root / single·root / list·root | 接管工作区 / 目录入口（`creator`）/ 非搜索态动作 |
| `sidebar.workspaces.session.{menu.item,row.action}` | list·root | 会话菜单项 / 悬停与归档间动作，读 `session` |
| `workspace.dialogs.directoryFlow` / `picker.directoryFlow` | single·root | 创建弹层目录流程（`creator`）/ 选择浮层底部目录操作（`close`） |
| `workspace.toast` | keyed·root | 按级别追加工作区提示，读 `notice`；`key: "success"` |

</details>

<details> <summary><b>详情与文件预览（16）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键或 select |
| --- | --- | --- |
| `sidebar.right.pane.tab` / `tab.title` | keyed·session | 详情内容前视图（`tab`/`open`，`key: "files"`）/ 替换页签按钮（`tab`/`title`/`selected`，`key: "changes"`） |
| `sidebar.right.tab.document` / `action` / `actions` | keyed / keyed / list·session | 替换预览（`key: "markdown"`）/ 按类型动作（`key: "text"`）/ 通用动作，读 `file`/`path`/`active` |
| `sidebar.right.tab.document.office.native` / `action` | single·session | 替换富文本预览 / 上方动作，读 `file`/`path`/`active` |
| `sidebar.right.tab.document.office.pdf` / `action` | keyed·session | PDF 接管 / 顶部动作，读 `file`/`path`/`active`；`key: "pdf"` |
| `sidebar.right.tab.document.office.spreadsheet` | keyed·session | 替换非空表格，读 `file`/`sheet`；`key: "table"` |
| `sidebar.right.tab.document.unpreviewable` | list·session | 无法预览时打开方式，读 `file`/`path`/`active` |
| `sidebar.right.tab.files.actions` / `menu.item` | list·session | 文件页签前动作（`name`）/ 页签条前菜单（`tab`/`open`） |
| `sidebar.right.tab.guide` / `actions` / `entry` | chain·session / list·root / keyed·session | 接管新页签启动器（`open`/`browse`，`select: p => p.open ?? null`）/ 顶部快捷（`open`）/ 启动器前入口（`open`，`key: "new"`） |

</details>

<details> <summary><b>工具调用（3）</b></summary>

| 槽位 | 类型·作用域 | 说明 / 附加字段 / 示例键 |
| --- | --- | --- |
| `tool.call.images` | single·session | 工具媒体卡文件链接位置，读 `tool`/`paths` |
| `tool.call.toolview` / `tool.view.cordis` | keyed·session | 按 `tool.name` 替换工具步骤（`tool`）/ 渲染可视卡片（`tool`/`block`）；`key: "read"` |

</details>
