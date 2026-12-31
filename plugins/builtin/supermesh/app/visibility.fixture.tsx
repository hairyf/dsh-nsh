import { startAppBuiltins } from "../../../../client/registry/app";
import { keymap, mount, signal, Text, View } from "nsh";
import { compactWindow } from "../../../../client/app/utils/geometry";
import { Backend } from "dsh-native";
import { Plugins } from "../../../../client/app/pages/extensions";
import { createDshStore } from "../../../../client/shared/app-store";
import { findSidebarPlugin } from "../../../../client/inject/app";
import { sidechatMeta } from "../../sidechat/meta";
import { supermeshMeta } from "../meta";

// Exercise real registry, host command merging and management with a remote desktop inventory.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  snapshot.commands = [{ name: "/supermesh", description: "host" }, { name: "other", description: "host" }];
  snapshot.skills = [{ name: "notes", description: "skill" }];
  const entries = [supermeshMeta, sidechatMeta].map(meta => ({
    moduleName: meta.packageName, entryId: meta.id, enabled: true, fiberPhase: "active",
  }));
  const bundles = entries.map(row => ({
    name: row.moduleName, installed: true, enabled: true, rows: [{ ...row, rowId: row.entryId }],
  }));
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      const value = action === "plugins/list" ? entries : action === "plugins/bundles" ? bundles :
        action === "plugins/market" ? bundles.map(b => ({ ...b, installed: false })) : null;
      return JSON.stringify({ ok: true, value });
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  startAppBuiltins(store);
  const route = signal("none");
  keymap.bind("mod+shift+r", () => {
    store.draft.set("/SuPeRmEsH keep");
    if (!store.sendPrompt(undefined, undefined, cmd => route.set(cmd))) route.set("blocked");
  }, { when: "always" });
  const state = () => [
    store.management.plugins().some(row => row.moduleName === supermeshMeta.packageName && row.enabled),
    !!findSidebarPlugin(store, "plugin:supermesh"),
    store.slashContributions().map(row => row.name).join(","), route(),
  ].join("|");
  return <View style={{ flex: 1 }}>
    <Text testID="state">{state()}</Text>
    <Text testID="draft">{store.draft() || "empty"}</Text>
    <Text testID="notice">{store.notice()?.detail ?? "none"}</Text>
    <Plugins store={store} compact={compactWindow()} navigate={() => {}} />
  </View>;
});
