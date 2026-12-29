import { expect, mock, test } from "bun:test";
import type { DshStore } from "../../shared/app-store";

mock.module("nsh", () => ({ platform: { desktop: true } }));
const { deleteArchivedChats, openArchivedChatDirectory, refreshArchivedChats, restoreArchivedChat } =
  await import("../../shared/archived-chats");

function signal<T>(value: T) {
  return Object.assign(() => value, { update(fn: (previous: T) => T) { value = fn(value); } });
}

function host() {
  const scope = signal(JSON.stringify(["local", null, "nsh"]));
  const rows = ["held", "available", "other"].map(id => ({ id, archived: id !== "other", backend: "dsh", state: "idle" }));
  const removed: string[] = [];
  const sessions = signal(rows);
  const folders = signal([{ sessionIds: rows.map(row => row.id) }]);
  const options = { canDelete: true, switchDevice: false, mismatch: false };
  const store = {
    sessions, folders, deviceScope: scope, runtime: () => ({ dshPid: 1 }), engineReady: () => true,
    replaceSessions: (next: typeof rows) => sessions.update(() => next), activeSessionId: () => null,
    async requestAsync(action: string, params: Record<string, unknown>) {
      if (action === "sessions/list") return rows;
      if (action === "sessions/searchArchive") {
        expect(params.archivedOnly).toBe(true);
        if (options.switchDevice) scope.update(() => "remote");
        return { owner: "grant", canDelete: options.canDelete };
      }
      expect(params.owner).toBe("grant");
      if (action === "sessions/openArchiveDirectory") {
        expect(params).toEqual({ owner: "grant", sessionId: "available" });
        return true;
      }
      if (action === "sessions/archive") {
        expect(params.value).toBe(false);
        return { sessionId: options.mismatch ? "other" : params.sessionId, flag: "archive", value: false };
      }
      expect(action).toBe("sessions/delete");
      expect(params.archivedOnly).toBe(true);
      const [id] = params.sessionIds as string[];
      removed.push(id);
      if (id === "held") throw Error("session/writer-held: session deletion HTTP 409 Conflict");
      return { deleted: 1 };
    },
  } as unknown as DshStore;
  return { store, sessions, folders, removed, options };
}

test("archived chats preflight old hosts, validate restore acknowledgements and open by id", async () => {
  const { store, sessions, options } = host();
  options.canDelete = false;
  expect((await refreshArchivedChats(store)).canDelete).toBeFalse();
  await openArchivedChatDirectory(store, "available");
  options.mismatch = true;
  await expect(restoreArchivedChat(store, "available")).rejects.toThrow("restore-mismatch");
  expect(sessions()[1].archived).toBeTrue();
  options.mismatch = false;
  await restoreArchivedChat(store, "available");
  expect(sessions()[1].archived).toBeFalse();
});

test("archive deletion deduplicates, commits successful rows and preserves individual failures", async () => {
  const { store, sessions, removed, folders } = host();
  expect(await deleteArchivedChats(store, ["held", "available", "other", "available"])).toEqual({
    deleted: 1, failed: 2, failures: [
      { id: "held", reason: "session/writer-held" }, { id: "other", reason: "session/not-archived" },
    ],
  });
  expect(removed).toEqual(["held", "available"]);
  expect(sessions().map(row => row.id)).toEqual(["held", "other"]);
  expect(folders()[0].sessionIds).toEqual(["held", "other"]);
});

test("archived chats discard grants when switching devices", async () => {
  const { store, removed, options } = host();
  options.switchDevice = true;
  await expect(deleteArchivedChats(store, ["available"])).rejects.toThrow("host-changed");
  expect(removed).toEqual([]);
});
