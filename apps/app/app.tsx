import { cleanup, mount, platform } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "./layout/shell";

export function App() {
  const store = createDshStore(new Backend());
  cleanup(store.startRuntime(platform.desktop));
  return <Shell store={store} />;
}

mount(App);
