import { host, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot, SessionSummary } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

// The test must never archive a real conversation, even on a configured host.
mount(() => {
  const native = new Backend();
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  snapshot.settings.lang = host.params.zh ? "zh-CN" : "en";
  snapshot.runtime.connected = true;
  snapshot.sessions = ["Selected conversation", "Other conversation", "Rejected archive", "Active work"].map((title, index): SessionSummary => ({
    title, id: String(index), state: index === 3 ? "running" : "idle", createdAt: 10, updatedAt: 20 - index, unread: false, pinned: false,
    archived: false, heldByPid: null, preview: "", backend: "dsh", model: null, effort: null, preset: "standard", permission: "workspace-write",
    folderId: null, parentSessionId: null, workspaceId: null, cwd: "/project", messageCount: 1,
  }));
  if (host.params.archiveSettings) {
    snapshot.pairedComputers = [];
    const workspaceId = "project-alpha";
    snapshot.workspaces = [
      {
        id: workspaceId,
        name: "Alpha project",
        path: "/projects/alpha",
        execHostId: null,
        gitBranch: null,
        order: 0,
      },
    ];
    const row = { ...snapshot.sessions[0], archived: true, cwd: "/projects/alpha" };
    snapshot.sessions.push(
      { ...row, id:"z", title:"Zebra", updatedAt:1700300000000, createdAt:1700000000000 },
      {
        ...row,
        id: "a",
        title: "Amber",
        workspaceId,
        cwd: "/elsewhere",
        updatedAt: 1700200000000,
        createdAt: 1700100000000,
      },
      { ...row, id:"other", title:"Launch", cwd:null, updatedAt:1700400000000, createdAt:1700200000000 },
      { ...row, id:"blank", title:"Hidden blank", projectionValues:{ blank:true } },
    );
  }
  let failList = !!host.params.archiveRetry;
  let permitted = !host.params.archiveUnsupported;
  let writerHeld = !!host.params.archivePartial;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      if (action === "git/review") return ok({files:[],fingerprint:"fixture"});
      if (action === "bootstrap") return ok(snapshot);
      if (action === "sessions/list") return ok(snapshot.sessions);
      if (action === "workspaces/list") return ok(snapshot.workspaces);
      if (action === "account/watch") return ok({ subscription: "test", revision: 1, credentialsRevision: 1,
        state: { status: "credential-stored", attempt: null }, problem: null,
        profile: { status: "ready", value: { name: "Example", avatarUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Crect width='24' height='24' fill='%23333'/%3E%3C/svg%3E" } } });
      if (action === "sessions/archive") throw Error("Archive must be asynchronous");
      return ok(null);
    },
    async dispatchAsync(action, params) {
      if (host.params.archiveSettings && action.startsWith("sessions/")) {
        const {sessionId, sessionIds, owner, archivedOnly, archivedMetadata} = JSON.parse(params);
        if (action === "sessions/list" && archivedMetadata && failList) {
          failList = false;
          throw Error("Could not load sessions");
        }
        if (action === "sessions/searchArchive") {
          const canDelete = permitted;
          permitted = true;
          return ok({owner:"archive-owner", canDelete});
        }
        if (action === "sessions/openArchiveDirectory") throw Error("Missing archive directory");
        if (action === "sessions/archive" && (owner !== "archive-owner" || !sessionId)) throw Error("Unexpected owner");
        if (action === "sessions/delete") {
          if (!archivedOnly || owner !== "archive-owner" || sessionIds.length !== 1 || !["z","a","other"].includes(sessionIds[0])) throw Error("Unexpected deletion");
          if (writerHeld && sessionIds[0] === "a") {
            writerHeld = false;
            throw Error("session/writer-held");
          }
          snapshot.sessions = snapshot.sessions.filter(row => row.id !== sessionIds[0]);
          return ok({deleted:1});
        }
      }
      if (action === "sessions/searchArchive") {
        const { sessionId, archivedOnly } = JSON.parse(params);
        if (!archivedOnly || !snapshot.sessions.some((s) => s.id === sessionId && s.archived)) {
          throw Error("Expected an archived conversation");
        }
        return ok({ owner: "archive-owner" });
      }
      if (action === "sessions/archive") {
        const { sessionId, value, owner, stopActivity } = JSON.parse(params);
        if (!value && owner !== "archive-owner") throw Error("Unexpected owner");
        if (!value && host.params.rejectUndo) throw Error("Restore refused");
        if (sessionId === "3" && value) {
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
