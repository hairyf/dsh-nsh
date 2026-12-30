import { defineExtension } from "@dsh-nsh/sdk";
import { useUI } from "@dsh-nsh/ui";
import { Greeting } from "./Greeting";

export default defineExtension({
  id: "__ID__",
  packageName: "__NAME__",
  apply(ctx) {
    const ui = useUI(ctx);
    ctx.slots.register({ name: "conversation.input.right", id: "__ID__" }, () =>
      Greeting({ ui, onPress: () => ctx.store.showNotice("__NAME__", "Hello!") }),
    );
    ctx.tui.register({
      meta: {
        id: "__ID__",
        packageName: "__NAME__",
        icon: "puzzle",
        title: { zh: "问候", en: "Greeting" },
        description: { zh: "显示问候", en: "Show greeting" },
      },
      mountPoints: ["tui.side-panel"],
      panelSlot: {
        id: "plugin:__ID__",
        num: "2",
        short: "Hi",
        label: "Greeting",
        commands: ["greeting"],
        labels: ["Greeting", "问候"],
        attachmentWarning: ["Text only", "仅文本"],
        create: () => ({
          pending: () => false,
          submit: (text) => ctx.store.showNotice("__NAME__", text),
          render: () => ui.Badge({ label: "Hello!" }),
        }),
      },
    });
  },
});
