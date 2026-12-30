# @dsh-nsh/sdk

为 NSH 0.11.1 的 API 1.0 客户端声明 DSH 插件。与同版本 @dsh-nsh/ui 一起作为开发依赖安装。`nsh check client` 生成宿主运行时类型。

```js
import { defineExtension } from "@dsh-nsh/sdk";

export default defineExtension({
  id: "org.example.dsh.greeting",
  packageName: "dsh-plugin-greeting",
  apply(ctx) {
    ctx.slots.register({ name: "conversation.input.right", id: "org.example.greeting" }, () =>
      ctx.ui.Badge({ label: "Hello" }),
    );
  },
});
```

`apply` 同步运行。通过 `ctx.app`、`ctx.tui`、`ctx.commands`、`ctx.actions` 注册额外入口。`ctx.effect` 管理清理函数，`ctx.request` 向当前设备发起请求。导出的 `ExtensionContext`、`SlotComponent`、`SlotName`、`AppPluginAdapter` 和 `TuiPluginAdapter` 用于 TSX 和编辑器补全。

[创建插件](https://github.com/hairyf/dsh-nsh/blob/main/docs/extensions.md) · [逐项槽位示例](https://github.com/hairyf/dsh-nsh/blob/main/docs/extension-slots.md) · [App 和终端](https://github.com/hairyf/dsh-nsh/blob/main/docs/extension-adapters.md)
