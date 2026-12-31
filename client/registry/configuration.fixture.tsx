import { startAppBuiltins } from "./app";
import { mount, signal, windowSize } from "nsh";
import { Plugins } from "../app/pages/extensions";
import type { DshStore } from "../shared/app-store";
import { createManagement } from "../shared/management";
import { inputBundle, readBundle } from "../../plugins/builtin/speech/meta";
import { thirdKernelMeta } from "../../plugins/builtin/kernel/meta";
import { createKernelPicker } from "../../plugins/builtin/kernel/shared/picker";

mount(() => {
  const selected = signal("");
  const settings = () => ({ lang: "en" });
  const management = createManagement({
    snapshot: { settings: settings() },
    async requestAsync(action: string) {
      if (action !== "plugins/bundles") return [];
      return [readBundle, inputBundle, thirdKernelMeta.packageName].map((name) => ({
        name,
        installed: true,
        enabled: true,
        official: true,
        rows: [],
      }));
    },
  } as unknown as Parameters<typeof createManagement>[0]);
  const bridge = {
    async requestAsync(): Promise<never> {
      throw Error("Offline");
    },
    showNotice() {},
  };
  const kernel = createKernelPicker(
    bridge,
    () => null,
    () => false,
    () => {},
  );
  const store = {
    ...bridge,
    settings,
    runtime: () => ({ connected: true, profile: "test", dshPid: 1 }),
    deviceScope: () => "test",
    engineReady: () => true,
    management,
    extensions: { kernel },
  } as unknown as DshStore;
  startAppBuiltins(store);
  return (
    <Plugins
      store={store}
      compact={windowSize().width < 840}
      configuration={selected}
      configure={selected.set}
      navigate={() => {}}
    />
  );
});
