import type { ExtensionContext } from "../../../client/inject/extension-context";
import { supermeshMeta } from "./meta";
import { supermeshAppPlugin } from "./app";
import { supermeshTuiPlugin } from "./tui";

export const policy = "managed";
export const inject = { plugins: ["dsh-supermesh"] };

export function apply(ctx: ExtensionContext) {
  ctx.commands.register({ name: supermeshMeta.id, meta: supermeshMeta });
  ctx.app.register(supermeshAppPlugin);
  ctx.tui.register(supermeshTuiPlugin);
}
