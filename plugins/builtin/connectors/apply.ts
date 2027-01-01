import type { ExtensionContext } from "@dsh-nsh/extensions";
import { connectorsAppPlugin } from "./app";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-connectors"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(connectorsAppPlugin);
}
