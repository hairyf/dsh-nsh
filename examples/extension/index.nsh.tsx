import type { DshNshAPI } from "@dsh-nsh/extensions";

const id = "org.example.dsh.greeting";

export default function activate(api: DshNshAPI) {
  return api.onEnabled(id, (ctx) => {
    const { Button, Badge } = ctx.ui;
    ctx.slots.register({ name: "conversation.input.right", id }, () => (
      <Button label="Hello" onPress={() => ctx.store.showNotice(ctx.packageName, "Hello!")} />
    ));
    ctx.tui.register({
      meta: {
        id,
        packageName: ctx.packageName,
        icon: "puzzle",
        title: { zh: "问候", en: "Greeting" },
        description: { zh: "显示问候", en: "Show greeting" },
      },
      mountPoints: ["tui.side-panel"],
      panelSlot: {
        id: "plugin:org.example.dsh.greeting",
        num: "2",
        short: "Hi",
        label: "Greeting",
        commands: ["greeting"],
        labels: ["Greeting", "问候"],
        attachmentWarning: ["Text only", "仅文本"],
        create: () => ({
          pending: () => false,
          submit: (text) => ctx.store.showNotice(ctx.packageName, text),
          render: () => <Badge label="Hello!" />,
        }),
      },
    });
  });
}
