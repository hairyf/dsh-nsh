import type { ExtensionContext } from "../../../client/inject/extension-context";
import { cuaAnimationsAppPlugin } from "./app";

export const policy = "managed";
export const inject = { plugins: ["@deepseek-ai/dsh-cua"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(cuaAnimationsAppPlugin);
}
