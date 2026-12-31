import { mount, signal } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { EngineRecovery } from "./engine-recovery";

mount(() => {
  const source = signal("npm");
  const store = {
    settings: () => ({ lang: "en" }),
    deviceScope: () => "local",
    runtime: () => ({ installation: { source: source(), version: "0.4.0-rc.1" } }),
    starting: () => true,
    startupFailure: signal(null),
    progress: () => ({ stage: "npm-download", percent: 0, message: "download · 3 packages" }),
    async requestAsync(action: string, args: { installSource: string }) {
      if (action !== "runtime/environmentSource") throw Error(action);
      source.set(args.installSource);
      return true;
    },
  } as unknown as DshStore;
  return <EngineRecovery store={store} />;
});
