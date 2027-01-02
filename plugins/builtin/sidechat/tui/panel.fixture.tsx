import { keymap, mount } from "nsh";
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
  const plugins = [
    { entryId: "timeline", moduleName: "@deepseek-ai/dsh-timeline", enabled: true },
    { entryId: sidechatMeta.id, moduleName: sidechatMeta.packageName, enabled: true },
  ];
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
  keymap.bind(
    "ctrl+shift+4",
    () => {
      store.management.plugins.update((rows) => rows.filter((row) => row.entryId !== "timeline"));
    },
    { when: "always", overFocused: true },
  );
  keymap.bind(
    "ctrl+shift+5",
    () => {
      store.transcript.update((state) => ({
        ...state,
        timeline: {
          ...state.timeline,
          activePlanId: "tasks",
          planTitle: "Verify changes",
          progressPercent: 35,
          tasks: [
            {
              id: "one",
              title: "Run tests",
              status: "active",
              priority: null,
              note: "",
              parentId: null,
              updatedAt: 1,
            },
          ],
        },
      }));
    },
    { when: "always", overFocused: true },
  );
  return <Shell store={store} />;
});
