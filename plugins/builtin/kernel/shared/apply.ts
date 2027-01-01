import type { ExtensionContext } from "@dsh-nsh/extensions";
import { thirdKernelMeta } from "../meta";
import { thirdKernelTuiPlugin } from "../tui";
import { mountKernel } from "./runtime";

export function apply(ctx: ExtensionContext) {
  const picker = mountKernel(ctx);
  ctx.tui.register(thirdKernelTuiPlugin);
  ctx.commands.register({
    name: "kernel",
    meta: thirdKernelMeta,
    overlay: "plugin:kernel",
    start() {
      picker.target.set(null);
      void picker.load();
    },
  });
}
