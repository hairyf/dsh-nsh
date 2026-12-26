import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot, SessionSummary } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

// The test must never archive a real conversation, even on a configured host.
mount(() => {
  const native = new Backend();
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.settings.activeBackend = "dsh";
  snapshot.runtime.connected = true;
  snapshot.sessions = ["Selected conversation", "Other conversation", "Rejected archive", "Active work"].map((title, index): SessionSummary => ({
    title, id: String(index), state: index === 3 ? "running" : "idle", createdAt: 10, updatedAt: 20 - index, unread: false, pinned: false,
    archived: false, heldByPid: null, preview: "", backend: "dsh", model: null, effort: null, preset: "standard", permission: "workspace-write",
    folderId: null, parentSessionId: null, workspaceId: null, cwd: "/project", messageCount: 1,
  }));
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, params) {
      if (action === "git/review") return ok({files:[],fingerprint:"fixture"});
      if (action === "bootstrap") return ok(snapshot);
      if (action === "sessions/list") return ok(snapshot.sessions);
      if (action === "account/watch") return ok({ subscription: "test", revision: 1, credentialsRevision: 1,
        state: { status: "credential-stored", attempt: null }, problem: null,
        profile: { status: "ready", value: { name: "Example", avatarUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Crect width='24' height='24' fill='%23333'/%3E%3C/svg%3E" } } });
      if (action === "sessions/archive") throw Error("Archive must be asynchronous");
      return ok(null);
    },
    async dispatchAsync(action, params) {
      if (action === "sessions/archive") {
        const { sessionId, value, owner, stopActivity } = JSON.parse(params);
        if (sessionId === '3') {
          await new Promise<void>(resolve => setTimeout(resolve, 450));
          if (!stopActivity) return ok({sessionId,flag:'session-active',owner:'fixture',activity:[{kind:'subagent',items:[{id:'a',label:'Reviewer'}]}]});
          if (owner !== 'fixture') throw Error('Wrong host');
        }
        if (sessionId === "2") return JSON.stringify({ ok: false, error: "Archive refused" });
        snapshot.sessions = snapshot.sessions.map(s => s.id === sessionId ? { ...s, archived: value } : s);
        return ok({ sessionId, flag: "archive", value });
      }
      return this.dispatch(action, params);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.activeSessionId.set("0");
  store.transcript.update(t => ({ ...t, sessionId: "0", title: "Selected conversation", cwd: "/project" }));
  return <Shell store={store} />;
});
