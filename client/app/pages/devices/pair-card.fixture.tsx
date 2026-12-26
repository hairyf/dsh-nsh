import { mount, signal, View } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../shared/app-store";
import type { BootstrapSnapshot } from "../../../shared/domain-types";
import { Button } from "../../../components/gallery-ui";
import { Devices } from "../devices";

mount(() => {
  const native = new Backend();
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  snapshot.settings.lang = "zh-CN";
  snapshot.runtime.connected = true;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  const pending = signal(false);
  let release!: () => void;
  const discovery = new Promise<void>(resolve => { release = resolve; });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      if (action === "bootstrap") return ok(snapshot);
      if (action === "remote/hosts") return ok([]);
      return ok(null);
    },
    async dispatchAsync(action) {
      if (action === "remote/gatewayStatus") {
        pending.set(true);
        await discovery;
        pending.set(false);
        return fail("gateway/unavailable: start the local dsh-go-agent-host and retry");
      }
      if (action === "remote/gatewayStart") {
        return fail("gateway/start-failed: pairing host could not start");
      }
      return ok(null);
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  return <View style={{ flex: 1 }}>
    <If when={pending()}><Button testID="finish-discovery" label="Finish discovery" onPress={() => release()} /></If>
    <Devices store={store} compact={false} navigate={() => {}} />
  </View>;
});
