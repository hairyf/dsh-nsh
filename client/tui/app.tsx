import { cleanup, mount } from "nsh";
import { startExtensionHost } from "../inject/extension-host";
import { EngineRecovery } from "./pages/engine-recovery";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./layout/shell";

export function TuiApp() {
  const store = createDshStore(new Backend(undefined, undefined, undefined, "tui"));
  store.management.watchPlugins();
  startExtensionHost(store);
  cleanup(store.startRuntime());
  return (
    <If
      when={!!store.startupFailure() || (store.starting() && !!store.runtime().installation)}
      else={<Shell store={store} />}
    >
      <EngineRecovery store={store} />
    </If>
  );
}

mount(TuiApp);
