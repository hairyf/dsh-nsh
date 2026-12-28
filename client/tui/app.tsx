import { cleanup, mount } from "nsh";
import { EngineRecovery } from "./pages/engine-recovery";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./layout/shell";

export function TuiApp() {
  const store = createDshStore(new Backend(undefined, undefined, undefined, "tui"));
  store.management.watchPlugins();
  cleanup(store.startRuntime());
  return (
    <If
      when={store.startupFailure() && store.runtime().engineMismatch}
      else={<Shell store={store} />}
    >
      <EngineRecovery store={store} />
    </If>
  );
}

mount(TuiApp);
