import { watchActions } from "../../plugins/adapt/actions";
import { cleanup, lifecycle, mount, platform } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./shell/shell";

export function App() {
  const store = createDshStore(new Backend());
  watchActions(store);
  store.management.watchPlugins(() => lifecycle() !== "background");
  cleanup(store.startRuntime(platform.desktop));
  return <Shell store={store} />;
}

mount(App);
