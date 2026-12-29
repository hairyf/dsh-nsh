import { mount, signal, windowSize } from "nsh";
import { Plugins } from "../../client/app/pages/extensions";
import type { DshStore } from "../../client/shared/app-store";
import { createManagement } from "../../client/shared/management";
import { inputBundle, readBundle } from "../adapt/speech/meta";
import { thirdKernelMeta } from "../adapt/kernel/meta";
import { createKernelPicker } from "../adapt/kernel/picker";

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
