import type { ExtensionContext } from "../../../client/inject/extension-context";
import { sidechatCommand } from "./meta";
import { sidechatAppPlugin } from "./app";
import { sidechatTuiPlugin } from "./tui";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-sidechat"] };

export function apply(ctx: ExtensionContext) {
  ctx.commands.register(sidechatCommand);
  ctx.app.register(sidechatAppPlugin);
  ctx.tui.register(sidechatTuiPlugin);
}
