import type { ExtensionContext } from "@dsh-nsh/extensions";
import { connectorsMeta } from "./meta";
import { ConnectorsContent } from "./app/mcp";
import { connectorsTuiPlugin } from "./tui";
import { connectorsAppPlugin } from "./app";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-connectors"] };

export function apply(ctx: ExtensionContext) {
  ctx.commands.register({ name: "mcp", meta: connectorsMeta });
  ctx.tui.register(connectorsTuiPlugin);
  ctx.app.register(connectorsAppPlugin);
  ctx.slots.register({ name: "plugins.library.page", key: "connectors" }, ConnectorsContent);
}
