import type { ExtensionContext } from "../../../client/inject/extension-context";
import { connectorsAppPlugin } from "./app";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-connectors"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(connectorsAppPlugin);
}
