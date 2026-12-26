import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import { Shell } from "../../../../client/tui/layout/shell";
import { sidechatMeta } from "../meta";

mount(() => {
  const backend = new Backend(undefined, undefined, undefined, "tui");
  // The management panel clears its inventory before dispatch when offline.
  const snapshot = JSON.parse(backend.bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  const plugins = [{ entryId: sidechatMeta.id, moduleName: sidechatMeta.packageName, enabled: true }];
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
    dispatch(action, args) {
      if (action === "bootstrap") return JSON.stringify({ ok: true, value: snapshot });
      if (action === "btw/status") return JSON.stringify({ ok: true, value: { installed: true, enabled: true } });
      if (action === "plugins/list") return JSON.stringify({ ok: true, value: plugins });
      if (action === "plugins/bundles") return JSON.stringify({ ok: true, value: [] });
      return backend.dispatch(action, args);
    },
  });
  store.management.plugins.set(plugins);
  return <Shell store={store} />;
});
