import type { ExtensionContext } from "../../../client/inject/extension-context";
import { execHostAppPlugin } from "./app";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-exec-host"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(execHostAppPlugin);
}
