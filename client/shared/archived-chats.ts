import { platform } from "nsh";
import type { DshStore } from "./app-store";
import type { RpcResult, SessionSummary } from "./domain-types";

type ArchiveStore = Pick<DshStore, "deviceScope" | "engineReady" | "runtime" | "sessions" | "replaceSessions"
  | "requestAsync" | "activeSessionId" | "newDraft" | "folders">;

function device(store: ArchiveStore) {
  const scope = store.deviceScope();
  const pid = store.runtime().dshPid;
  return () => {
    if (!store.engineReady() || store.deviceScope() !== scope || store.runtime().dshPid !== pid) {
      throw Error("session/host-changed");
    }
  };
}

export function canOpenArchivedChatDirectory(store: ArchiveStore) {
  return platform.desktop && store.engineReady() && store.deviceScope().startsWith('["local",');
}

export function canDeleteArchivedChat(store: ArchiveStore, session: SessionSummary) {
  return session.archived && session.backend === "dsh" && session.state !== "running" &&
    store.deviceScope().startsWith('["local",') && store.engineReady();
}

export async function refreshArchivedChats(store: ArchiveStore) {
  const check = device(store);
  check();
  const before = store.sessions();
  const rows = await store.requestAsync<SessionSummary[]>("sessions/list", { archivedMetadata: true });
  check();
  if (!Array.isArray(rows)) throw Error("session/invalid-list");
  // Avoid overwriting concurrent changes to the sidebar while the inventory was in flight.
  if (before === store.sessions()) store.replaceSessions(rows);
  const candidate = store.sessions().find(row => canDeleteArchivedChat(store, row));
  if (!candidate) return { canDelete: false };
  const grant = await authorize(store, candidate.id, check);
  check();
  return { canDelete: grant.canDelete === true };
}

async function authorize(store: ArchiveStore, sessionId: string, check: () => void) {
  check();
  const session = store.sessions().find(row => row.id === sessionId && row.archived);
  if (!session) throw Error("session/not-archived");
  const grant = await store.requestAsync<RpcResult<"sessions/searchArchive">>("sessions/searchArchive", { sessionId, archivedOnly: true });
  check();
  if (!grant?.owner || !store.sessions().some(row => row.id === sessionId && row.archived && row.backend === session.backend)) {
    throw Error("session/archive-changed");
  }
  return grant;
}

export async function openArchivedChatDirectory(store: ArchiveStore, sessionId: string) {
  if (!canOpenArchivedChatDirectory(store)) throw Error("session/local-only");
  const check = device(store);
  const { owner } = await authorize(store, sessionId, check);
  check();
  const opened = await store.requestAsync<boolean>("sessions/openArchiveDirectory", { sessionId, owner });
  check();
  if (opened !== true) throw Error("session/open-failed");
}

export async function restoreArchivedChat(store: ArchiveStore, sessionId: string) {
  const check = device(store);
  const { owner } = await authorize(store, sessionId, check);
  check();
  const result = await store.requestAsync<RpcResult<"sessions/archive">>("sessions/archive", { sessionId, value: false, owner });
  check();
  if (result?.sessionId !== sessionId || result.flag !== "archive" || result.value !== false) {
    throw Error("session/restore-mismatch");
  }
  store.sessions.update(rows => rows.map(row => row.id === sessionId ? { ...row, archived: false } : row));
}

export async function deleteArchivedChats(store: ArchiveStore, ids: readonly string[]) {
  const check = device(store);
  const targets = new Set(ids);
  const failures: { id: string; reason: string }[] = [];
  let owner: string | undefined;
  let deleted = 0;
  for (const sessionId of targets) {
    check();
    const row = store.sessions().find(item => item.id === sessionId);
    try {
      if (!row?.archived) throw Error("session/not-archived");
      if (row.state === "running") throw Error("session/active");
      if (!canDeleteArchivedChat(store, row)) throw Error("session/archive-unavailable");
      const grant = await authorize(store, sessionId, check);
      check();
      if (owner && owner !== grant.owner) throw Error("session/host-changed");
      owner = grant.owner;
      if (!grant.canDelete) throw Error("session/archive-unavailable");
      // Each acknowledgement commits one row. Never retry a lost deletion response.
      const result = await store.requestAsync<RpcResult<"sessions/delete">>("sessions/delete", {
        sessionIds: [sessionId], owner, archivedOnly: true,
      });
      check();
      if (result?.deleted !== 1) throw Error("session/delete-mismatch");
    } catch (error) {
      check();
      const message = error instanceof Error ? error.message : String(error);
      const reason = message.split(": session deletion HTTP")[0];
      if (reason === "session/host-changed") throw error;
      failures.push({ id: sessionId, reason });
      continue;
    }
    deleted++;
    store.sessions.update(rows => rows.filter(session => session.id !== sessionId));
    store.folders.update(rows => rows.map(folder => ({ ...folder, sessionIds: folder.sessionIds.filter(id => id !== sessionId) })));
    if (store.activeSessionId() === sessionId) store.newDraft();
  }
  return { deleted, failed: failures.length, failures };
}
