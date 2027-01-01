import { host, mount } from "nsh";
import { Backend } from "dsh-native";
import { startExtensionHost } from "../inject/extension-host";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./layout/shell";

// Prompt, clipboard and plugin interactions use the native backend without installing DSH.
mount(() => {
  const store = createDshStore(new Backend(undefined, undefined, undefined, "tui"));
  if (host.params.installing) {
    const installation = (source: "npm" | "npmmirror") =>
      store.runtime.update((status) => ({
        ...status,
        phase: "downloading",
        installation: { source, version: "0.4.0-rc.1" },
      }));
    installation("npm");
    store.settings().lang = "en";
    store.starting.set(true);
    store.progress.set({ stage: "npm-download", percent: 0, message: "download · 3 packages" });
    const request = store.requestAsync;
    store.requestAsync = async <T,>(action: string, args: Record<string, unknown> = {}) => {
      if (action !== "runtime/environmentSource") return request<T>(action, args);
      const source = args.installSource;
      if (source !== "npm" && source !== "npmmirror") throw Error("Invalid source");
      installation(source);
      return true as T;
    };
  }
  store.management.watchPlugins();
  startExtensionHost(store);
  return <Shell store={store} />;
});
