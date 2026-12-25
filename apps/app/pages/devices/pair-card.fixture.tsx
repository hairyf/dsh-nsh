import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../shared/app-store";
import type { BootstrapSnapshot } from "../../../../shared/domain-types";
import { Devices } from "../devices";

mount(() => {
  const native = new Backend();
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  snapshot.settings.lang = "zh-CN";
  snapshot.runtime.connected = true;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      if (action === "bootstrap") return ok(snapshot);
      if (action === "remote/hosts") return ok([]);
      if (action === "remote/gatewayStatus") {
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
  return <Devices store={store} compact={false} navigate={() => {}} back={() => {}} />;
});
