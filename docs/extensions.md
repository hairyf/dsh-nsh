# DSH NSH 客户端扩展 API 1.0

一个 npm 包可以携带 Cordis 后端、DSH Web 入口和 NSH 签名包。宿主使用 NSH 0.11.1，ID 为 `dev.dshnsh.app`。

```text
dsh-plugin-greeting/
  package.json
  cordis.patch.yml
  index.js
  client/index.js
  client/index.nsh.js
  client/Greeting.tsx
  client/nsh.json
  client/index.nshpkg
```

## 构建和发布

参考 [NSH 入口](../plugins/adapt/extension-example/client/index.nsh.js) 和 [Host 类型](../client/inject/extension-host.ts)。默认导出调用 `host.define({id, packageName, apply})`，返回它提供的卸载函数。模块求值及默认导出只声明扩展。订阅、请求、UI 注册放在同步的 `apply(ctx)` 中。切换设备、停用或卸载时宿主逆序释放注册和 effect。使用 `ctx.request(action,args)` 的异步调用在上下文失效后拒绝过期结果。

开发者先在 npm 包目录外生成密钥并签发精确 ID 证书。根私钥离线保管。已有证书的开发者从最后一步开始，发布新版本时递增 build。

```sh
nsh keygen ../keys/root
nsh keygen ../keys/release
nsh certify --root ../keys/root.secret --key ../keys/release.pub --apps org.example.dsh.greeting -o ../keys/release.cert
nsh publish client/index.nsh.js --extension --host dev.dshnsh.app --api 1.0 --id org.example.dsh.greeting --app-version 1.0.0 --build 1 --key ../keys/release.secret --cert ../keys/release.cert -o client/index.nshpkg
```

在现有 package.json 添加以下字段，用 root.pub 中的完整 Base64 公钥替换占位符。npm 发布清单需包含客户端产物。已认证开发者使用项目根公钥及对应证书。[申请认证](../plugins/developers/README.md)

```json
{
  "name": "dsh-plugin-greeting",
  "dshNsh": {
    "id": "org.example.dsh.greeting",
    "root": "<root.pub>",
    "extension": "./client/index.nshpkg"
  }
}
```

## 安装、更新和撤销

安装 npm 包后，客户机会从已安装的 profile 直接依赖中读取固定路径的包，大小上限为 8 MiB。已安装插件可从操作菜单选择「安装本机扩展」。配对设备各自确认。原生对话框显示 npm 包名、签名 ID、根指纹和认证状态。允许后扩展可在共享 VM 中使用宿主权限及数据。取消会保留已安装的后端。设备把精确 ID、npm 包名和根公钥保存在本机应用的 updates 目录，项目保留 dev.dshnsh.*。变更绑定时先选择「卸载本机扩展并撤销信任」，再重启应用清空已加载模块。

## 接口

宿主按 [NSH 官方扩展 API](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/website/zh-CN/docs/extensions.md) 调用 `Extensions.activate(host)`。扩展仅导入类型、NSH 模块及自己的组件。宿主在已存在的布局中渲染组件，组件与宿主共享同一个 NSH 实例、主题和响应式图。图片等资源由 NSH 打包到扩展 ID 专属的资源路径。可对照[官方 Android 示例](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/crates/nsh-platform-android/tests/extensions/App.tsx)。

- `ctx.slots.register(options, Component)` 与 `ctx.slots.registerFactory(options, Component)` 直接复用 DSH 0.4.0-rc.1 的 SlotCore。组件使用 NSH，接收 store、sessionId、Slot 和宿主传入的 owner 字段。可使用 id、order、priority、key、children、select 和 inject。chain 选择首个非空匹配并传入 matched。通过 `ctx.slots.inject(name, start)` 跟随声明生命周期，通过 `ctx.slots.Slot` 渲染子槽位，通过 `ctx.slots.factory(name)` 读取组件工厂。
- [槽位声明](../client/inject/dsh-slots.ts) 覆盖官方发行包中的 159 个静态契约。当前宿主已挂载的原生位置见下表。其他声明可由扩展组合渲染，官方 React hooks、Store seats 和未挂载页面的自动投影仍待适配。
- `ctx.app.register(adapter)` 和 `ctx.tui.register(adapter)` 使用现有 [App](../client/inject/app-types.ts) 和 [TUI](../client/inject/tui-types.ts) 适配器形状。涵盖模式、设置、工作区、启动器、侧栏、预览、面板及弹层。命令用 `ctx.commands.register(command)`。所有 adapter 的 meta.packageName 与声明的 npm 包名一致。使用 `ctx.effect(() => dispose)` 管理自定义资源。

## 已挂载的原生位置

| 宿主位置 | 槽位 |
| --- | --- |
| [app.tsx](../client/app/app.tsx) | `shell.leading`、`shell.bottom`、`shell.overlay` |
| [chrome.tsx](../client/app/shell/chrome.tsx) | `conversation.header.leading`、`conversation.session.header.actions`、`conversation.session.header.utilities` |
| [composer-dock.tsx](../client/app/features/chat/composer-dock.tsx) | `conversation.input.left`、`conversation.input.right`、`conversation.input.dock`、`conversation.composer.dock`、`conversation.input.overlay` |
| [directory.tsx](../client/app/pages/directory.tsx) | `settings.notice`、`settings.general.group.display.item`、`settings.general.group.interaction.item`、`settings.general.group.notifications.item`、`settings.general.group`、`settings.general.item` |
| [extensions.tsx](../client/app/pages/extensions.tsx) | `plugins.detail.badge`、`plugins.detail.actions`、`plugins.add.actions` |
| [message-empty.tsx](../client/app/features/chat/message-empty.tsx) | `conversation.hero.brand.mark`、`conversation.hero.headline`、`conversation.hero.options` |
| [message-row.tsx](../client/app/features/chat/message-row.tsx) | `conversation.chat.user.before`、`conversation.chat.user.images`、`conversation.chat.user-actions`、`conversation.chat.assistant-actions`、`conversation.chat.turnTail` |
| [plugin-components.tsx](../client/app/pages/plugin-components.tsx) | `plugins.detail.section`、`plugins.bundle.settings`、`plugins.bundle.config` |
| [sessions-drawer.tsx](../client/app/features/sessions/sessions-drawer.tsx) | `sidebar.footer.action` |
| [workspace-list.tsx](../client/app/features/sessions/workspace-list.tsx) | `sidebar.session.row.leading`、`sidebar.session.row.trailing`、`sidebar.session.row.hover`、`sidebar.workspaces.session.row.action` |

## 构建宿主

运行 `cargo fetch --locked` 后，使用 `bun scripts/test-extension-engine.ts` 运行 NSH 更新与本机授权回归测试。

先运行 `bun install --frozen-lockfile`。prepare 解压校验过 SHA-256 的 nsh-engine 0.11.1 到 .audit/nsh-engine 并应用 [补丁](../patches/nsh-engine-0.11.1.patch)。Rust 专项构建可单独执行 `bun scripts/patch-engine.ts`。Cargo 和 NSH 生成的原生工作区继承根 Cargo.toml 的覆盖项。升级 NSH 时同步更新摘要和补丁，复测冷启动、下载、热安装、试运行转正式、撤销和回滚下限。
