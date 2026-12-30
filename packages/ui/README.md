# @dsh-nsh/ui

在 NSH 扩展里复用接收设备的界面控件。配合同版本 @dsh-nsh/sdk，在 `apply(ctx)` 或其创建的组件内调用 `useUI(ctx)`。组件从宿主取得主题和运行时。

```tsx
import { useUI } from "@dsh-nsh/ui";
import type { ExtensionContext } from "@dsh-nsh/sdk";

export function mountGreeting(ctx: ExtensionContext) {
  const { Button } = useUI(ctx);
  return ctx.slots.register(
    { name: "conversation.input.right", id: "org.example.greeting" },
    () => (
      <Button size="small" label="Hello" onPress={() => ctx.store.showNotice("Hello", "DSH")} />
    ),
  );
}
```

`HostUI` 提供 Button、Toggle、Sheet、Section、Card、Caption、Row、Badge、Status、Spinner、Meter。组件参数见 [HostUI 类型](https://github.com/hairyf/dsh-nsh/blob/main/packages/ui/index.d.ts)。

[创建插件](https://github.com/hairyf/dsh-nsh/blob/main/docs/extensions.md) · [挂载点参考](https://github.com/hairyf/dsh-nsh/blob/main/docs/extension-slots.md)
