import { keymap, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import { Shell } from "../../../../client/tui/layout/shell";
import { connectorsMeta } from "../meta";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.settings.launchpad = false;
  snapshot.settings.sidePanel.open = false;
  snapshot.settings.sidePanel.splitEnabled = true;
  snapshot.runtime.connected = true;
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  let enabled = true;
  const rows = () =>
    enabled
      ? [{ entryId: connectorsMeta.id, moduleName: connectorsMeta.packageName, enabled }]
      : [];
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  let server = "Example";
  let reads = 0;
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
    dispatch(action, args) {
      switch (action) {
        case "bootstrap":
          return ok(snapshot);
        case "settings/update":
          snapshot.settings = { ...snapshot.settings, ...JSON.parse(args) };
          return ok(snapshot.settings);
        case "plugins/list":
          return ok(rows());
        case "plugins/bundles":
          return ok([]);
        case "mcp/list":
          return ok({
            available: true,
            revision: String(++reads),
            servers: [{ id: "example", name: server, state: "on", inherited: false }],
          });
        case "mcp/status":
          return ok([{ name: "Example", configured: true, status: { state: "ready" } }]);
        case "mcp/save": {
          const { draft, revision } = JSON.parse(args);
          if (
            revision !== String(reads) ||
            draft.transport !== "streamable-http" ||
            draft.url !== "https://example.invalid/mcp"
          )
            throw Error("Unexpected save");
          server = draft.name;
          return ok(null);
        }
        default:
          return ok(null);
      }
    },
  });
  store.management.plugins.set(rows());
  keymap.bind(
    "mod+shift+4",
    () => {
      enabled = !enabled;
      store.management.plugins.set(rows());
    },
    { when: "always", overFocused: true },
  );
  return <Shell store={store} />;
});
