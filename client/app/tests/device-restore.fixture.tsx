import { cleanup, host, mount, platform, signal, Storage, Text, View } from "nsh";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";
import { Button } from "../../components/gallery-ui";

// Exercise the normal store, runtime poller and Shell with an in-memory transport only.
mount(() => {
  const calls = signal<string[]>([]);
  const foreground = signal<boolean[]>([]);
  const preview = signal(false);
  void Storage.getItem("fixture.preview").then(value => preview.set(value === "1"));
  const fault = signal("");
  const computers = ["other", "saved", "approval", "waiting", "offline", "recovery"].map((id, i) => ({
    id, name: id + " PC", publicKey: id, addresses: [], platform: "windows", lastConnectedAt: 10 - i, connected: false,
  }));
  const runtime = { connected: false, phase: "stopped", profile: "test", safeMode: false, lastError: null, startupLog: [] };
  const models = [{ id: "demo", provider: "example", label: "Demo", efforts: [], contextWindow: 8192, maxOutput: 1024 }];
  const snapshot = {
    version: "test", runtime, pairedComputers: computers, models,
    settings: { lang: "en", colorScheme: "system", profile: "test", defaultModel: "example/demo", defaultPreset: "standard",
      defaultPermission: "ask", defaultEffort: "", safeMode: false, chatTextSize: "medium",
      shortcuts: {}, statusBar: {}, sidePanel: { splitEnabled: false, open: false, ratio: 0.5, activePanel: "" } },
    inventoryDevice: host.params.inventoryDevice,
    sessions: host.params.inventoryDevice
      ? [
          {
            id: "cached",
            backend: "dsh",
            title: "Cached conversation",
            state: "idle",
            createdAt: 1,
            updatedAt: 1,
            messageCount: 1,
          },
        ]
      : [],
    workspaces: [],
    folders: [],
    terminals: [],
    shells: [],
    remoteHosts: [],
    channels: [],
    skills: [],
    presets: [],
    permissions: [],
    git: { isRepo: false, branch: "", headShort: "", dirtyCount: 0, worktrees: [], changedFiles: [], pullRequest: null },
  };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const runtimeSnapshot = () => {
    const busy = runtime.phase === "starting";
    const progress = busy ? { stage: "plugins", percent: 85, message: "" } : undefined;
    return JSON.stringify({ status: runtime, busy, progress });
  };
  function finishLocal() {
    runtime.connected = true;
    runtime.phase = "ready";
  }
  if (host.params.liveDevice) {
    finishLocal();
    for (const computer of computers) computer.connected = computer.id === host.params.liveDevice;
  }
  let ticket = 0;
  let installed = host.params.installed === true;
  function dispatch(action: string) {
    if (action === "mobile/beginSwitch") return ok(String(++ticket));
    if (action === "mobile/cancelSwitch") {
      calls.update((list) => [...list, "cancel"]);
      return ok(true);
    }
    if (action === "mobile/installed") return ok(installed);
    if (action === "mobile/uninstall") {
      calls.update((list) => [...list, "uninstall"]);
      installed = false;
      if (!computers.some((computer) => computer.connected)) {
        runtime.connected = false;
        runtime.phase = "stopped";
      }
      return ok({ status: runtime });
    }
    if (action === "bootstrap") return ok(snapshot);
    if (action === "catalog/read") return ok({ models, commands: [], skills: [], presets: [], errors: [], pending: false, selection: null });
    if (action === "sessions/list" || action === "sessions/cached" || action === "workspaces/list") return ok([]);
    if (action === "account/watch") return ok({ revision: 1, credentialsRevision: 0, state: { status: "signed-out" } });
    if (action === "remote/accountStatus") return ok({ signedIn: true, hosts: [], providers: [], serverUrl: "https://example.invalid" });
    if (["account/startSignIn", "remote/pairComputer", "remote/disconnectComputer", "remote/forgetComputer"].includes(action)) calls.update(list => [...list, action]);
    return ok(null);
  }
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot), runtimeSnapshot, dispatch,
    localRuntimeAvailable: () => host.params.bundled === true,
    setLocalRuntimeForeground(value) {
      queueMicrotask(() => foreground.update((events) => [...events, value]));
    },
    async dispatchAsync(action, params) {
      if (action !== "remote/connectComputer" && action !== "mobile/switch")
        return dispatch(action);
      const { id, local } = JSON.parse(params);
      if (local) {
        if (!installed) return ok({ needsSetup: true });
        calls.update((list) => [...list, "local"]);
        if (host.params.waitLocal) return new Promise<string>(() => {});
        for (const item of computers) item.connected = false;
        finishLocal();
        return ok({ status: runtime });
      }
      const computer = computers.find(c => c.id === id);
      calls.update(list => [...list, id]);
      if (id === "waiting" || (id === "saved" && fault() && host.params.waitReconnect)) {
        return new Promise<string>(() => {});
      }
      if (!computer || (id === "approval" && calls().length === 1)) return JSON.stringify({ ok: false, error: "gateway/approval-required" });
      if (fault() || id === "offline" || (id === "recovery" && calls().length === 1)) {
        return JSON.stringify({ ok: false, error: fault() || "Network is unreachable: wss://private.invalid?token=secret" });
      }
      for (const item of computers) item.connected = item === computer;
      runtime.connected = true;
      runtime.phase = "ready";
      return ok({ computer, status: runtime });
    },
    startRuntime() {
      calls.update(list => [...list, "local"]);
      if (host.params.failOnce && calls().length === 1) {
        const lastError = "Could not set up the bundled iOS runtime.";
        return JSON.stringify({ status: { ...runtime, phase: "error", lastError }, busy: false });
      }
      if (host.params.waitLocal) runtime.phase = "starting";
      else finishLocal();
      return runtimeSnapshot();
    },
    startServer: () => "", pollEventsJson: () => "[]", version: () => "", profile: () => "test",
    defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  cleanup(store.startRuntime(platform.desktop));
  const drop = (error: string) => {
    fault.set(error);
    runtime.connected = false;
    store.runtime.set({ ...store.runtime(), connected: false });
  };
  return (
    <View style={{ flex: 1 }}>
      <If when={!preview()}>
        <Text testID="device-calls">{"calls:" + calls().join(",")}</Text>
      </If>
      <If when={!!host.params.liveDevice}>
        <Text testID="device-status">{store.engineReady() ? "Online" : "Offline"}</Text>
      </If>
      <If when={foreground().length > 0}>
        <Text testID="device-foreground">{foreground().join(",")}</Text>
      </If>
      <If when={host.params.waitLocal && store.starting()}>
        <Button testID="finish-local" label="Finish" onPress={finishLocal} />
      </If>
      <If when={!preview() && calls()[0] === "saved"}>
        <View style={{ flexDirection: "row" }}>
          <Button testID="drop-link" label="Drop" onPress={() => drop("Network is unreachable")} />
          <Button
            testID="block-link"
            label="Block"
            onPress={() => drop("gateway/approval-required")}
          />
          <Button testID="restore-link" label="Restore" onPress={() => fault.set("")} />
        </View>
      </If>
      <Shell store={store} />
    </View>
  );
});
