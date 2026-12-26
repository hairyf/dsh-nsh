import { cleanup, mount, platform, signal, Text, View } from "nsh";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// Exercise the normal store, runtime poller and Shell with an in-memory transport only.
mount(() => {
  const calls = signal<string[]>([]);
  const computers = ["other", "saved", "approval", "waiting"].map((id, i) => ({
    id, name: id + " PC", publicKey: id, addresses: [], platform: "windows", lastConnectedAt: 10 - i, connected: false,
  }));
  const runtime = { connected: false, phase: "stopped", profile: "test", safeMode: false, lastError: null, startupLog: [] };
  const models = [{ id: "demo", provider: "example", label: "Demo", efforts: [], contextWindow: 8192, maxOutput: 1024 }];
  const snapshot = {
    version: "test", runtime, pairedComputers: computers, models,
    settings: { lang: "en", colorScheme: "system", profile: "test", defaultModel: "example/demo", defaultPreset: "standard",
      defaultPermission: "ask", defaultEffort: "", safeMode: false, chatTextSize: "medium",
      shortcuts: {}, statusBar: {}, sidePanel: { splitEnabled: false, open: false, ratio: 0.5, activePanel: "" } },
    workspaces: [], folders: [], terminals: [], sessions: [], shells: [], remoteHosts: [], channels: [], skills: [], presets: [], permissions: [],
    git: { isRepo: false, branch: "", headShort: "", dirtyCount: 0, worktrees: [], changedFiles: [], pullRequest: null },
  };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const runtimeSnapshot = () => JSON.stringify({ status: runtime, busy: false });
  function dispatch(action: string) {
    if (action === "bootstrap") return ok(snapshot);
    if (action === "catalog/read") return ok({ models, commands: [], skills: [], presets: [], errors: [], pending: false, selection: null });
    if (action === "sessions/list" || action === "sessions/cached" || action === "workspaces/list") return ok([]);
    if (action === "account/watch") return ok({ revision: 1, credentialsRevision: 0, state: { status: "signed-out" } });
    if (action === "remote/accountStatus") return ok({ signedIn: true, hosts: [], providers: [], serverUrl: "https://example.invalid" });
    if (action === "account/startSignIn" || action === "remote/pairComputer") calls.update(list => [...list, action]);
    return ok(null);
  }
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot), runtimeSnapshot, dispatch,
    async dispatchAsync(action, params) {
      if (action !== "remote/connectComputer") return dispatch(action);
      const { id } = JSON.parse(params);
      const computer = computers.find(c => c.id === id);
      calls.update(list => [...list, id]);
      if (id === "waiting") return new Promise<string>(() => {});
      if (!computer || (id === "approval" && calls().length === 1)) return JSON.stringify({ ok: false, error: "gateway/approval-required" });
      computer.connected = runtime.connected = true;
      runtime.phase = "ready";
      return ok({ computer, status: runtime });
    },
    startRuntime() {
      calls.update(list => [...list, "local"]);
      runtime.connected = true;
      runtime.phase = "ready";
      return runtimeSnapshot();
    },
    startServer: () => "", pollEventsJson: () => "[]", version: () => "", profile: () => "test",
    defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  cleanup(store.startRuntime(platform.desktop));
  return <View style={{ flex: 1 }}>
    <Text testID="device-calls">{"calls:" + calls().join(",")}</Text>
    <Shell store={store} />
  </View>;
});
