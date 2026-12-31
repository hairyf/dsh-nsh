import { watchActions } from "../inject/actions";
import { cleanup, lifecycle, mount, platform, View } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./shell/shell";
import { FirstLaunch } from "./ui/first-launch";

export function App() {
  const store = createDshStore(new Backend());
  watchActions(store);
  store.management.watchPlugins(() => lifecycle() !== "background");
  cleanup(store.startRuntime(platform.desktop));
  return (
    <View style={{ flex: 1 }}>
      <Shell store={store} />
      <If when={platform.desktop}>
        <FirstLaunch />
      </If>
    </View>
  );
}

mount(App);
