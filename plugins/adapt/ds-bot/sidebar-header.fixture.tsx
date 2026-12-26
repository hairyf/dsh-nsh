import { keymap, mount } from "nsh";
import { Backend } from "dsh-native";
import { Shell } from "../../../client/app/shell/shell";
import { createDshStore } from "../../../client/shared/app-store";
import { supermeshMeta } from "../supermesh/meta";
import { modeInventory } from "./mode-inventory";

// Use the real shell, inventory checks, mode, and sidebar adapter. Only the host is simulated.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  const inventory = modeInventory(true);
  const entry = { entryId: "panel", moduleName: supermeshMeta.packageName, enabled: true, fiberPhase: "active" };
  const team = {
    revision: 1, mainBotId: "chief", bots: [
      { id: "chief", name: "Chief", sessionId: "chief-session", main: true },
      { id: "a", name: "Atlas", sessionId: "s" },
    ], rooms: [],
    inbox: { items: [] }, work: { approvals: [] }, questions: {}, models: [], prefs: {},
  };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      if (action === "plugins/list") return ok([...inventory.plugins, entry]);
      if (action === "plugins/bundles") return ok(inventory.bundles);
      if (action === "schedules/list") return ok([]);
      if (action === "dsh/http") {
        const request = JSON.parse(args);
        if (request.path === "/api/bot") {
          const endpoint = request.body.endpoint;
          const value = endpoint === "state" ? team : endpoint === "chat"
            ? { sessionId: "s", items: [{ kind: "bot", text: "Hello Atlas" }] }
            : { boot: "test", seq: 0, reset: true, notices: [] };
          return ok({ ok: true, value });
        }
      }
      return ok(null);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  // Simulate host inventory events while the adapter owns the content pane.
  keymap.bind({
    "mod+shift+i": () => store.activateDevice("second"),
    "mod+shift+d": () => store.management.plugins.update(rows => rows.map(row =>
      row.entryId === "include:bot" ? { ...row, enabled: !row.enabled } : row)),
    "mod+shift+x": () => {
      store.management.plugins.update(rows => rows.filter(row => row.entryId === entry.entryId));
      store.management.bundles.set([]);
    },
    "mod+shift+j": () => store.management.plugins.update(rows => rows.map(row =>
      row.entryId === entry.entryId ? { ...row, enabled: !row.enabled } : row)),
    "mod+shift+u": () => store.management.plugins.update(rows => rows.filter(row => row.entryId !== entry.entryId)),
  }, { when: "always" });
  return <Shell store={store} />;
});
