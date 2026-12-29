import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// A selected conversation without starting the runtime, creating a session
// on disk or depending on the machine's conversation history.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  snapshot.shells = ["fixture-shell"];
  const cwd = "/fixture";
  const path = "greeting.txt";
  const content = "Hello workspace";
  let gatewayReads = 0;
  let n = 0;
  const ok = (value:unknown) => JSON.stringify({ok:true,value});
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      const params = JSON.parse(args);
      if (action === "settings/update") {
        for (const key of ["sidePanel", "statusBar", "shortcuts"]) {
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
