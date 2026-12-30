# 为 DSH 插件添加 NSH 客户端

一个 npm 包同时分发 Cordis 后端和签名的 NSH 客户端。已有 Web 客户端的插件可以继续提供各自的 Web 入口。NSH 加载 `client/index.nshpkg`，App 和终端在同一入口里分别注册界面。

[159 个 DSH 槽位和逐项用法](extension-slots.md) · [15 个 App 入口、终端、命令和动作](extension-adapters.md) · [申请认证、审核和撤销](../plugins/developers/README.md)

## 创建第一个按钮

准备 [Bun](https://bun.sh/) 和 [NSH 0.11.1](https://github.com/longbridge/nsh/releases/tag/v0.11.1)，确保 `nsh --version` 显示该版本。当前工具包随源码提供。下面从空的工作目录开始，在宿主仓库旁创建独立插件。

```sh
git clone -b feat/nsh-extension-host https://github.com/hairyf/dsh-nsh.git
bun ./dsh-nsh/packages/cli/index.js create dsh-plugin-greeting --id org.example.dsh.greeting --local ./dsh-nsh
cd dsh-plugin-greeting
bun install
bun run build
nsh check client
bun run verify
bun pm pack --dry-run
```

将 `org.example.dsh.greeting` 换成自己控制的反向域名。仅用小写字母、数字、短横线和点，每段以字母开头，`dev.dshnsh.*` 由宿主保留。默认 npm 名取目录名，作用域包可传 `--name @example/dsh-plugin-greeting`。工具发布到 npm 后也可以用 `bunx @dsh-nsh/cli create dsh-plugin-greeting --id org.example.dsh.greeting`。

| 生成的文件 | 用途 | 随插件发布 |
| --- | --- | --- |
| `package.json` | npm 名、版本、入口、产物、根公钥和开发依赖 | 是 |
| `index.js` | Cordis 后端的 `apply(ctx)` | 是 |
| `cordis.patch.yml` | 通过 `dsh.bundle.patch` 向 DSH 注册后端 | 是 |
| `client/index.nsh.js` | NSH 默认导出，注册 App 输入区按钮和 TUI 面板 | 编入签名包 |
| `client/Greeting.tsx` | 原生按钮组件，在这里改标签和交互 | 编入签名包 |
| `client/nsh.json`、`client/tsconfig.json` | 入口、构建号、原生类型检查 | 开发时使用 |
| `client/index.nshpkg` | 签名后的代码和资源，最大 8 MiB | 是 |

用 `bun run dev` 监听 client 目录并重新打包。每次向设备发布新包时递增 `client/nsh.json` 的整数 `build`，同步 npm 和客户端版本号，再执行 `bun run build`。`bun run verify` 核对签名、宿主、API、扩展 ID、npm 版本和构建号。`bun pm pack --dry-run` 检查实际发布清单。使用本地源码开发时，发布前应将 `file:` 开发路径换成可供协作者安装的版本并移除本地 overrides。

## 已有 Cordis 插件接入

在空目录按上一步生成示例。把 `client` 内的源码和配置复制到现有插件，已有的 `client/index.js` 可与 `index.nsh.js` 并存。合入示例的 devDependencies、脚本、`dshNsh` 字段和 `files` 里的 `client/index.nshpkg`。确保原有 Cordis 入口和补丁都在发布清单里。将下面示例的 ID 和包名替换为你的值，首次构建会写入 `dshNsh.root`。

```json
{
  "name": "dsh-plugin-greeting",
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } },
  "dshNsh": {
    "id": "org.example.dsh.greeting",
    "extension": "./client/index.nshpkg"
  }
}
```

三个工具包安装在插件的开发依赖里。`--local` 会把它们指向检出的源码。NSH CLI 在 `nsh check client` 时生成 `nsh` 和 `nsh/base` 的类型。宿主提供运行时和 DSH 的 SlotCore。

- [@dsh-nsh/cli](../packages/cli/README.md) 提供创建、密钥管理、监听、构建、验证和认证申请。
- [@dsh-nsh/sdk](../packages/sdk/README.md) 提供 `defineExtension`、[上下文及槽位类型](../packages/sdk/index.d.ts) 和 [App、TUI 类型](../packages/sdk/adapters.d.ts)。
- [@dsh-nsh/ui](../packages/ui/README.md) 提供 `useUI(ctx)`，复用当前设备的原生控件、主题和响应式环境。

## 注册和生命周期

将下方代码作为 `client/index.nsh.js` 可只注册一个按钮。在 TSX 文件中写 JSX，JS 入口里使用函数调用。完整的双端代码见[脚手架入口](../packages/cli/template/entry.js)和[按钮组件](../packages/cli/template/Greeting.tsx)。

```js
import { defineExtension } from "@dsh-nsh/sdk";
import { useUI } from "@dsh-nsh/ui";

export default defineExtension({
  id: "org.example.dsh.greeting",
  packageName: "dsh-plugin-greeting",
  apply(ctx) {
    const { Button } = useUI(ctx);
    ctx.slots.register({ name: "conversation.input.right", id: "org.example.greeting" }, () =>
      Button({
        label: "Hello",
        size: "small",
        onPress: () => ctx.store.showNotice("Greeting", ctx.store.activeSessionId() ?? "Draft"),
      }),
    );
  },
});
```

NSH 调用默认导出，`defineExtension` 将声明交给 `host.define`。宿主等设备就绪、插件清单可用、后端启用且本机绑定匹配后才调用同步的 `apply(ctx)`。所有订阅和请求都放进这个阶段。每个注册函数返回可提前调用的清理函数，`apply` 也可以返回一个清理函数。

- 在 `ctx.effect(() => subscribe(...))` 中启动订阅并返回取消函数。禁用、卸载、断开或换机时宿主逆序释放资源。
- `ctx.request(action, args)` 调用当前设备已有的管理 RPC，沿用其权限判断。上下文销毁后请求会拒绝过期结果。捕获错误，回写前核对草稿或会话归属。
- 在 [DSH 槽位表](extension-slots.md) 中按页面查找 `single`、`list`、`keyed`、`chain` 和 `hoc`。表内标明每个原生位置、键、附加参数及示例。Web 的 React Hooks 和 Store seats 需改写为 NSH 信号及上下文。自有页面、面板和编辑器交互见 [App 与 TUI 扩展](extension-adapters.md)。

## 签名与本机安装

验证安装时使用包含本分支改动的打包版 DSH NSH。检查宿主资源目录中的 `nsh/app.json`，应用 ID 应为 `dev.dshnsh.app`。单独执行 `nsh build client/app/app.tsx` 或 `nsh build client/tui/app.tsx` 只用于检查字节码，这两个入口会得到临时应用 ID。开发服务器也使用单独的加载流程。

首次构建使用 `~/.nsh/publishers/<id>/`，创建社区根密钥、独立的发布密钥和精确 ID 的证书。可以用 `DSH_NSH_KEYS` 指向仓库外的专用目录。保管好 `root.secret` 和 `release.secret`。日常打包只需发布私钥、证书和根公钥，可把根私钥转移到离线存储。认证为可选流程，具体见[开发者认证](../plugins/developers/README.md)。

1. 在宿主插件管理页安装已发布的 npm 包。已有插件也可以在操作菜单选「安装本机扩展」。宿主读取当前 profile 直接依赖里的固定文件。配对设备经 DSH NSH 管理 RPC 传输，直连官方 DSH gateway 时缺少此接口。
2. 在接收设备核对 npm 名、签名 ID、SHA-256 根指纹及开发者认证状态。选择「信任并安装」后，扩展在本机共享 VM 内运行，能访问宿主数据和权限。取消只保留后端安装。每台设备自行决定是否授权。
3. 在 App 新会话输入区找到 Hello，点击应出现通知。在 TUI 的侧栏面板找到 Greeting。禁用插件检查两个入口撤下，重新启用检查入口恢复。
4. 更新时沿用相同的 ID、包名和根，递增 build。需要换根、改绑或停用发布者时，选择「卸载本机扩展并撤销信任」并重启，清空已载入的模块。新绑定需要再次确认。

| 现象 | 核对项 |
| --- | --- |
| 插件只有后端 | 检查 profile 直接依赖、发布清单、`dshNsh`、设备管理 RPC 和客户端宿主版本。 |
| 认证签名无法安装 | 检查客户端版本是否包含该登记、证书有效期、撤销记录和发布公钥，确认本机旧授权已撤销。 |
| 更新被拒绝 | 比较已安装的 build，检查 `nsh --version`、宿主 `dev.dshnsh.app` 和 API `1.0`，再运行 `bun run verify`。 |
| 挂载点没有出现 | 核对 `packageName`、ID、后端启用状态和入口触发条件，检查 keyed 的键或 chain 的 select 返回值。 |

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

调整适配器合约后运行 `bun scripts/extension-sdk.ts` 重新生成发布类型。升级 NSH 时同步更新补丁及摘要，复测冷启动、热安装、试运行、撤销和回滚。参考 [NSH 扩展指南](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/website/zh-CN/docs/extensions.md) 和 [Android 宿主示例](https://github.com/longbridge/nsh/blob/a19b7ae7327820fb7e9a2a806ca58af050150a7c/crates/nsh-platform-android/tests/extensions/App.tsx)。
