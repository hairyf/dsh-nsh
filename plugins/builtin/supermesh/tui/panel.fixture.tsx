import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import { Shell } from "../../../../client/tui/layout/shell";
import { sidechatMeta } from "../../sidechat/meta";
import { timelineMeta } from "../../timeline/meta";
import { supermeshMeta } from "../meta";

mount(() => {
  const backend = new Backend(undefined, undefined, undefined, "tui");
  const snapshot = JSON.parse(backend.bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.runtime.connected = true;
  let first = true;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const plugins = [sidechatMeta, timelineMeta, supermeshMeta].map((meta) => ({
    entryId: meta.id,
    moduleName: meta.packageName,
    enabled: true,
  }));
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
    dispatch(action, args) {
      if (action === "bootstrap") return ok(snapshot);
      if (action === "plugins/list") return ok(plugins);
      if (action === "plugins/bundles") return ok([]);
      if (action !== "dsh/http") return backend.dispatch(action, args);
      switch (JSON.parse(args).path) {
        case "/api/supermesh/status": return ok({ state: "running" });
        case "/api/supermesh/ticket/count":
          if (first) { first = false; throw Error("Tickets offline"); }
          return ok({ queued: 5, running: 2, ready: 1, done: 17 });
        case "/api/supermesh/pending": return ok({ pendingAsks: [{}], readyResults: [] });
        default: throw Error("Unexpected path");
      }
    },
  });
  store.management.plugins.set(plugins);
  return <Shell store={store} />;
});
