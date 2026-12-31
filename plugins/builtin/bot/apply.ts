import type { ExtensionContext } from "../../../client/inject/extension-context";
import { notificationValue } from "../../../client/shared/notification-settings";
import { dsBotAppPlugin } from "./app/adapter";
import { botSessionIds } from "./notice/subscription";
import { bindLiveServices } from "./shared/live/services";

export const policy = "required";
export const inject = { plugins: ["ds-bot"] };
export const mode = dsBotAppPlugin;

export function apply(ctx: ExtensionContext) {
  ctx.app.register(dsBotAppPlugin);
  bindLiveServices(ctx);
  for (const option of dsBotAppPlugin.notificationOptions ?? []) {
    ctx.settings.register({
      id: option.id,
      kind: "switch",
      get title() {
        return option.title[ctx.store.settings().lang === "zh-CN" ? 0 : 1];
      },
      get: () => notificationValue(ctx.store.settings(), option),
      set(value) {
        if (!ctx.store.updateSettings({ notificationPreferences: { [option.id]: value } }))
          throw Error("Could not update notification preferences");
      },
    });
  }
  ctx.provide("bot", { sessionIds: () => Array.from(botSessionIds(ctx.store) ?? []) });
}
