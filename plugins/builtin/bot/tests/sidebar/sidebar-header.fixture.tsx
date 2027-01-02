import { keymap, mount, platform } from "nsh";
import { Backend } from "dsh-native";
import { Shell } from "../../../../../client/app/shell/shell";
import { createDshStore } from "../../../../../client/shared/app-store";
import { supermeshMeta } from "../../../supermesh/meta";
import { modeInventory } from "../../shared/mode-inventory";

// Use the real shell, inventory checks, mode, and sidebar adapter. Only the host is simulated.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  const inventory = modeInventory(true);
  let googleReady = false;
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
      if (action === "bootstrap") return ok(snapshot);
      if (platform.desktop && action === "remote/gatewayStatus") return ok({ name: "Development workstation with a deliberately long device name" });
      if (action === "mobile/beginSwitch") return ok("switch");
      if (action === "mobile/installed") return ok(false);
      if (action === "mobile/switch" || action === "remote/connectComputer") {
        const { id, local } = JSON.parse(args);
        if (local) return ok({ needsSetup: true });
        const computer = snapshot.pairedComputers.find((c: { id: string }) => c.id === id);
        if (!computer || id === "pc-0") return JSON.stringify({ ok: false, error: "Offline" });
        for (const c of snapshot.pairedComputers) c.connected = c === computer;
        return ok({ computer, status: snapshot.runtime });
      }
      if (action === "plugins/list") return ok([...inventory.plugins, entry]);
      if (action === "plugins/bundles")
        return ok([
          ...inventory.bundles,
          {
            name: "@deepseek-ai/dsh-client-ui-connectors",
            installed: true,
            enabled: true,
            rows: [],
          },
        ]);
      if (action === "plugins/market" || action === "mcp/status") return ok([]);
      if (action === "mcp/list") return ok({ available: true, revision: "1", servers: [] });
      if (action === "skills/inventory") return ok({ items: [] });
      if (action === "schedules/list") return ok([]);
      if (action === "providers/list" || action === "providers/oauthList")
        return ok({ providers: [], revision: 1 });
      if (action === "providers/save") {
        const { provider, apiKey } = JSON.parse(args);
        googleReady = provider.id === "google" && !!apiKey && provider.enabled;
        return ok({ providers: [{ ...provider, hasApiKey: !!apiKey }], revision: 2 });
      }
      if (action === "dsh/http") {
        const request = JSON.parse(args);
        if (request.path === "/api/bot") {
          const endpoint = request.body.endpoint;
          if (endpoint === "voice-status")
            return ok({
              ok: true,
              value: {
                prefs: { liveEngine: "gemini", liveInputMode: "vad", geminiRealtimeVoice: "Aoede" },
                realtime: {
                  wsRelay: true,
                  gemini: { configured: googleReady, model: "live-test", voices: ["Aoede"] },
                },
                tts: {},
              },
            });
          const value =
            endpoint === "state"
              ? team
              : endpoint === "chat"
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
    "mod+shift+p": () => {
      snapshot.pairedComputers = Array.from({ length: 9 }, (_, i) => ({
        id: `pc-${i}`, name: `Computer ${i}`, publicKey: `test-${i}`, addresses: [],
        platform: "windows", lastConnectedAt: 10 - i, connected: false,
      }));
      store.pairedComputers.set(snapshot.pairedComputers);
    },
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
