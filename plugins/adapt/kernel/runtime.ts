import { effect } from "nsh";
import { createKernelPicker } from "./picker";
import { ROUTE_PREFIX } from "./shared/constants";
import { thirdKernelMeta } from "./meta";
import type { connectBridge } from "../../../client/shared/bridge";

export function createKernelRuntime(
  bridge: ReturnType<typeof connectBridge>,
  session: () => string | null,
  chinese: () => boolean,
  selected: (sessionId: string, provider: string, model: string) => void,
  enabled: (meta: typeof thirdKernelMeta) => boolean,
) {
  const available = () => enabled(thirdKernelMeta);
  const kernel = createKernelPicker(bridge, session, chinese, selected, available);
  let wasAvailable = available();
  effect(() => {
    const current = available();
    if (wasAvailable && !current) kernel.invalidate();
    wasAvailable = current;
  });
  return {
    kernel,
    modelAvailable: (provider: string) => !provider.startsWith(ROUTE_PREFIX) || available(),
    reset: () => kernel.reset(),
    command: {
      name: "kernel",
      meta: thirdKernelMeta,
      overlay: "plugin:kernel" as const,
      start: () => {
        kernel.target.set(null);
        void kernel.load();
      },
    },
  };
}
