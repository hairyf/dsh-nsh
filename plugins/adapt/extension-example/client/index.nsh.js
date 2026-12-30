import { defineExtension } from "@dsh-nsh/sdk";
import { useUI } from "@dsh-nsh/ui";
import { Greeting } from "./Greeting";

export default defineExtension({
  id: "org.example.dsh.greeting",
  packageName: "dsh-plugin-greeting",
  apply(ctx) {
    const { Badge } = useUI(ctx);
    return ctx.slots.inject("conversation.input.right", () =>
      ctx.slots.register({ name: "conversation.input.right", id: "greeting", order: 100 }, () =>
        Greeting({ Badge }),
      ),
    );
  },
});
