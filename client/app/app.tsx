import { startExtensionHost } from "../inject/extension-host";
import { Slot } from "../inject/slots";
import { cleanup, lifecycle, mount, platform, View } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../shared/app-store";
import { Shell } from "./shell/shell";
import { FirstLaunch } from "./ui/first-launch";

export function App() {
  const store = createDshStore(new Backend());
  startExtensionHost(store);
  store.management.watchPlugins(() => lifecycle() !== "background");
  cleanup(store.startRuntime(platform.desktop));
  return (
    <View style={{ flex: 1 }}>
      <Slot name="shell.leading" store={store} />
      <Shell store={store} />
      <Slot name="shell.bottom" store={store} />
      <Slot name="shell.overlay" store={store} />
      <Slot name="shell.quota-notice" store={store} />
      <Slot
        name="app-cast.overlay"
        store={store}
        entryKey={store.deviceScope()}
        owner={{ device: store.deviceScope() }}
      />
      <If when={platform.desktop}>
        <FirstLaunch
          pending={() => store.starting() || store.catalogPending()}
          installing={() => !!store.runtime().installation}
        />
      </If>
    </View>
  );
}

mount(App);
