import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.runtime.connected = false;
  snapshot.pairedComputers = [];
  snapshot.remoteHosts = [{ id: "lan", kind: "lan", name: "Laptop", address: "192.168.1.2", port: 4000, username: null, fingerprint: null, relayUrl: null, latencyMs: null, hasDsh: false, connected: false }];
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch: action => JSON.stringify({ ok: true, value: action.startsWith("remote/account") ? {
      serverUrl: "https://dsh.r2049.cn", signedIn: false, hosts: [], busy: null,
      providers: ["GitHub", "知乎", "Google", "QQ", "DSBot"].map(id => ({ id, displayName: id })),
    } : null }),
    startRuntime: () => JSON.stringify({ busy: false, status: {
      ...snapshot.runtime, phase: "error", lastError: "Could not launch DSH. Check the executable and profile.",
    }}),
    runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  return <Shell store={store} />;
});
