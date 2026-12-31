import type { ExtensionContext } from "../../../client/inject/extension-context";
import { thirdKernelMeta } from "./meta";
import { thirdKernelAppPlugin } from "./app";
import { thirdKernelTuiPlugin } from "./tui";

export const policy = "managed";
export const inject = { plugins: ["dsh-third-kernel"] };

export function apply(ctx: ExtensionContext) {
  ctx.app.register(thirdKernelAppPlugin);
  ctx.tui.register(thirdKernelTuiPlugin);
  const picker = ctx.store.extensions.kernel;
  const generation = picker.generation();
  ctx.commands.register({
    name: "kernel",
    meta: thirdKernelMeta,
    overlay: "plugin:kernel",
    start() {
      picker.target.set(null);
      void picker.load();
    },
  });
  return () => {
    // A device reset can start the next detection before the old scope disposes.
    if (picker.generation() === generation) picker.invalidate();
  };
}
