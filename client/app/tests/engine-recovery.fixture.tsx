import { host, mount, signal, Text } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { StartupRecovery } from "../pages/startup-recovery";
import type { MobileConnection } from "../utils/mobile-connection";

mount(() => {
  const attempts = signal(0);
  const result = signal("");
  const starting = signal(false);
  const store = {
    deviceScope: () => "local",
    settings: () => ({ lang: "zh-CN" }),
    runtime: () => ({
      engineMismatch: host.params.details ? undefined : {
        installed: "0.2.2-rc.2",
        required: "0.3.0-rc.x",
        baseline: "0.3.0-rc.2",
        explicit: false,
      },
    }),
    starting,
    progress: () => ({ stage: "npm", percent: 65, message: "installing @deepseek-ai/dsh via npm · 42 packages", elapsedSeconds: 17 }),
    startupFailure: signal({ message: host.params.details ? "npm install timed out" : "Incompatible DSH", safeMode: true }),
    async requestAsync(action: string) {
      if (action !== "runtime/updateUseBaseline") throw Error(action);
      attempts.update((n) => n + 1);
      if (attempts() === 1) throw Error("busy");
      return true;
    },
    ensureRuntime(safe: boolean) {
      if (host.params.install) starting.set(true);
      else result.set(["started", attempts(), safe].join(":"));
    },
  } as unknown as DshStore;
  const connection = {
    busy: () => false,
    resumeFailure: () => null,
    mode: () => ({ kind: "local" }),
    activeTitle: () => "本机",
    resumeLocal: store.ensureRuntime,
  } as unknown as MobileConnection;
  return (
    <If when={store.startupFailure() && !result()} else={<Text>{result() || "cancelled"}</Text>}>
      <StartupRecovery store={store} connection={connection} />
    </If>
  );
});
