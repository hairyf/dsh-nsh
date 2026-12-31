import type { ExtensionContext } from "../../../client/inject/extension-context";
import { dsBotAppPlugin } from "./app/adapter";
import { botSessionIds } from "./notice/subscription";

export const policy = "required";
export const inject = { plugins: ["ds-bot"] };
export const mode = dsBotAppPlugin;

export function apply(ctx: ExtensionContext) {
  ctx.app.register(dsBotAppPlugin);
  ctx.provide("bot", { sessionIds: () => Array.from(botSessionIds(ctx.store) ?? []) });
}
