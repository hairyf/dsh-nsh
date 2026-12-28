import { cleanup, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./layout/shell";

export function TuiApp() {
  const store = createDshStore(new Backend(undefined, undefined, undefined, "tui"));
  store.management.watchPlugins();
  cleanup(store.startRuntime());
  return <Shell store={store} />;
}

mount(TuiApp);
