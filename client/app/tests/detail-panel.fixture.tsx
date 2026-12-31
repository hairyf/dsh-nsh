import { host, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// A selected conversation without starting the runtime, creating a session
// on disk or depending on the machine's conversation history.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  if (host.params.execution) {
    snapshot.settings.defaultModel = "deepseek-official/flash";
    snapshot.models = [{ provider: "deepseek-official", id: "flash", label: "DeepSeek Flash", efforts: ["high"] }];
  }
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  snapshot.shells = ["fixture-shell"];
  const cwd = "/fixture";
  if (host.params.mentions) {
    snapshot.settings.hardwareEnterSends = true;
    snapshot.sessions = ["detail-panel-test", "历史/😀"].map(id => ({
      id, title: id === "历史/😀" ? "Special]\\title" : "Active chat", cwd, backend: "dsh",
      state: "idle", archived: false, createdAt: 10, updatedAt: 10,
    }));
  }
  const path = "greeting.txt";
  const content = "Hello workspace";
  let gatewayReads = 0;
  let n = 0;
  const ok = (value:unknown) => JSON.stringify({ok:true,value});
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      const params = JSON.parse(args);
      if (host.params.usage && action === "dsh/rpc") {
        if (params.method === "session/list") return ok({ items: [{ sessionId: "usage", updatedAt: Date.now() }] });
        if (params.method === "session/events") {
          const records = ["alpha", "beta", "alpha"].map((provider, seq) => ({
            type: "event",
            event: {
              type: "assistant/message", seq, time: Date.now(),
              data: {
                turn: seq + 1, step: 1, message: { source: { provider, model: seq === 2 ? "second" : "shared" } },
                usage: { inputTokens: 50, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 },
              },
            },
          }));
          return ok({ cursor: records.length - 1, hasMore: false, records });
        }
      }
      if (host.params.execution && action === "dsh/rpc") {
        if (params.method === "models/catalog") return ok({
          default: { provider: "deepseek-official", model: "flash" },
          groups: [{ id: "deepseek-official", name: "DeepSeek", models: [
            { id: "flash", name: "DeepSeek Flash", reasoning: { efforts: [{ id: "high", name: "High" }] } },
          ] }],
          failures: [], auxiliaryAutomatic: "primary",
          auxiliarySlots: [
            { settingsNs: "auxiliary-model-session-title", label: { zh: "会话标题", en: "Chat titles" }, defaultModel: "auxiliary", defaultEffort: "lowest" },
            { settingsNs: "auxiliary-model-translation", label: { zh: "翻译", en: "Translation" }, defaultModel: "auxiliary", defaultEffort: "lowest" },
          ],
        });
        if (params.method === "settings/describe") return ok({ writable: true, namespaces: [
          { ns: "auxiliary-model", revision: 1, value: { model: "automatic" } },
          { ns: "auxiliary-model-session-title", revision: 1, value: {} },
          { ns: "auxiliary-model-translation", revision: 1, value: {} },
        ] });
      }
      if (action === "settings/update") {
        for (const key of ["sidePanel", "statusBar", "shortcuts", "notificationPreferences"]) {
          if (params[key]) params[key] = { ...snapshot.settings[key], ...params[key] };
        }
        snapshot.settings = { ...snapshot.settings, ...params };
        return ok(snapshot.settings);
      }
      if (action === "settings/get" || action === "settings/reload") return ok(snapshot.settings);
      const { id } = params;
      if (action === "terminal/create")
        return ok({
          id: String(++n),
          shell: "fixture-shell",
          title: "Shell " + n,
          cols: 80,
          rows: 24,
          running: true,
        });
      if (action === "terminal/read")
        return ok({
          id,
          offset: 0,
          data: "",
          reset: false,
          running: true,
          title: "Shell " + id,
          cols: 80,
          rows: 24,
        });
      if (action.startsWith("terminal/")) return ok({ ok: true });
      if (host.params.mentions && action === "files/list") {
        if (params.path === "my dir") {
          const folder = "very-long-directory-name-for-a-narrow-window";
          return ok([
            { name: "child.ts", path: cwd + "/my dir/child.ts", isDir: false },
            { name: folder, path: cwd + "/my dir/" + folder, isDir: true },
          ]);
        }
        return ok([{ name: "my dir", path: cwd + "/my dir", isDir: true }, { name: path, path, isDir: false }]);
      }
      if (action === "files/list") return ok([{ name: path, path, isDir: false }]);
      if (action === "files/preview") return ok({ name: path, kind: "text", content });
      if (action === "git/review")
        return ok({
          root: cwd,
          branch: "fixture",
          fingerprint: "fixture",
          files: [
            {
              path,
              status: "M",
              added: 1,
              removed: 1,
              staged: false,
              unstaged: true,
              binary: false,
              truncated: false,
              patch: `@@ -1 +1 @@\n-Hello\n+${content}`,
            },
          ],
        });
      if (action === "remote/gatewayStatus") return ok({ name: `Computer ${++gatewayReads}` });
      if (action === "bootstrap") return ok(snapshot);
      return ok(null);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  const sessionId = "detail-panel-test";
  store.activeSessionId.set(sessionId);
  store.transcript.update((t) => ({ ...t, sessionId, cwd, title: "Panel motion" }));
  return <Shell store={store} />;
});
