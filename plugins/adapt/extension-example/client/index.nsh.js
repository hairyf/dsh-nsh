import { Greeting } from "./Greeting";

/** @param {import("../../../../client/inject/extension-host").ExtensionHost} host */
export default function activate(host) {
  return host.define({
    id: "org.example.dsh.greeting",
    packageName: "dsh-plugin-greeting",
    apply(ctx) {
      return ctx.slots.inject("conversation.input.right", () =>
        ctx.slots.register(
          { name: "conversation.input.right", id: "greeting", order: 100 },
          Greeting,
        ),
      );
    },
  });
}
