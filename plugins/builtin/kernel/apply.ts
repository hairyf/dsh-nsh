import type { ExtensionContext } from "@dsh-nsh/extensions";
import { thirdKernelAppPlugin } from "./app";
import { apply as applyKernel } from "./shared/apply";

export const policy = "managed";
export const inject = { plugins: ["dsh-third-kernel"] };

export function apply(ctx: ExtensionContext) {
  applyKernel(ctx);
  ctx.app.register(thirdKernelAppPlugin);
}
