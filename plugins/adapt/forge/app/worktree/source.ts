import {
  cleanup,
  computed,
  effect,
  lifecycle,
  linkedSignal,
  platform,
  signal,
  untracked,
} from "nsh";
import { currentWindow } from "nsh/desktop";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { GitStatusInfo } from "../../../../../client/shared/domain-types";
import { createPreviewCache, previewValue } from "../../../../../client/shared/conversation-cache";
import { watchDsh } from "../../../../../client/shared/dsh-stream";
import { localWorkspace, relative } from "../../../../../client/shared/workspace-access";
import { worktreeText } from "./locale";
import {
  type Checkout,
  type RequestResult,
  type WorktreeRequest,
  type WorktreeState,
} from "./model";

// A draft has no Host session. Reuse only a session in the selected workspace on the same device.
function draftSource(store: DshStore) {
  if (store.activeSessionId()) return null;
  const cwd = store.transcript().cwd || store.workspaces()[0]?.path;
  if (!cwd) return null;
  const matching = store.workspaces().filter((row) => relative(row.path, cwd) === "");
  const workspace = matching[0];
  if (matching.some((row) => row.execHostId !== workspace.execHostId)) return null;
  const session = store
    .sessions()
    .find(
      (row) =>
        row.backend === "dsh" &&
        !row.archived &&
        row.cwd &&
        relative(row.cwd, cwd) === "" &&
        (workspace ? row.workspaceId === workspace.id : !row.workspaceId),
    );
  return {
    cwd,
    scope: session?.id,
    hostId: workspace?.execHostId,
    branch: workspace?.gitBranch,
    local: localWorkspace(store, cwd),
  };
}

async function inspectDraft(
  store: DshStore,
  source: NonNullable<ReturnType<typeof draftSource>>,
): Promise<Checkout | null> {
  const { cwd, scope, hostId, local, branch } = source;
  let text = "";
  if (local) {
    const head = await store
      .requestAsync<{ content: string }>("files/read", { cwd, path: ".git/HEAD" })
      .catch(() => null);
    text = head?.content?.trim() ?? "";
  } else if (scope) {
    const head = await store
      .requestAsync<{ text: string }>("dsh/rpc", {
        method: "workspaceFiles/read",
        args: {
          workspaceFileScopeId: scope,
          location: {
            path: cwd.replace(/[\\/]$/, "") + "/.git/HEAD",
            ...(hostId ? { hostId } : {}),
          },
          range: { limit: 1 },
        },
      })
      .catch(() => null);
    text = head?.text?.trim() ?? "";
  }
  const ref = /^ref: refs\/heads\/(.+)$/.exec(text);
  if (ref) return { branch: ref[1], commit: null };
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(text))
    return { branch: null, commit: text.slice(0, 7) };
  // A linked worktree or a nested folder can have no .git/HEAD of its own.
  if (!local) return branch ? { branch, commit: null } : null;
  const status = await store.requestAsync<GitStatusInfo>("git/status", { cwd });
  if (!status.isRepo) return null;
  return {
    branch: status.branch && status.branch !== "HEAD" ? status.branch : null,
    commit: status.headShort || null,
  };
}

type Cleanup = { revision: number; status: "scheduled" | "removed" | "retained" | "failed" } | null;

function archiveNotices(store: DshStore) {
  const t = worktreeText(store);
  let disposed = false;
  let previous = new Set<string>();
  const read = (sessionId: string, revision: number | null) =>
    store
      .requestAsync<Cleanup>("dsh/rpc", {
        method: "worktreeUi/worktreeCleanup",
        args: { sessionId, revision },
      })
      .catch(() => null);
  async function check(sessionId: string, multiple: boolean) {
    const archived = () =>
      !disposed && store.sessions().some((row) => row.id === sessionId && row.archived);
    let state = await read(sessionId, null);
    if (!archived()) return;
    if (state?.status === "scheduled") {
      if (!multiple) store.showNotice("DSH", t("toast.archiveCleanupScheduled"), "success");
      state = await read(sessionId, state.revision);
    }
    if (archived() && state?.status === "failed")
      store.showNotice("DSH", t("toast.archiveCleanupFailed"), "warning");
  }
  effect(() => {
    const rows = store.sessions().filter((row) => row.backend === "dsh");
    const newlyArchived = rows.filter((row) => row.archived && previous.has(row.id));
    previous = new Set(rows.filter((row) => !row.archived).map((row) => row.id));
    for (const row of newlyArchived) void check(row.id, newlyArchived.length > 1);
  });
  cleanup(() => {
    disposed = true;
  });
}

export function worktreeSource(store: DshStore) {
  const t = worktreeText(store);
  const previews = createPreviewCache<WorktreeState>();
  const draft = signal<Checkout | null>(null);
  const pending = signal<{
    sessionId: string;
    generation: number;
    request: WorktreeRequest | null;
  } | null>(null);
  const session = store.activeSessionId;
  const ready = computed(() => !store.syncing() && !store.syncError());
  const createdAt = computed(() => {
    const id = session();
    return id ? store.sessions().find((entry) => entry.id === id)?.createdAt : undefined;
  });
  const key = computed(() => [session(), createdAt()]);
  const state = linkedSignal((): WorktreeState | null => previews.read(key()) ?? null);
  const stale = linkedSignal((): boolean => {
    key();
    ready();
    return !!session();
  });
  const draftInfo = computed(() => draftSource(store));
  const draftKey = computed(() => JSON.stringify(draftInfo()));
  const refresh = signal(0);
  const win = platform.desktop ? currentWindow() : null;
  let focused = true;
  let disposed = false;
  let revisiting = false;
  let queued = false;
  archiveNotices(store);

  effect(() => {
    const sessionId = session();
    if (!sessionId || !ready()) return;
    const current = key();
    let latest: WorktreeState | null | undefined;
    const close = watchDsh<WorktreeState>(
      store,
      "worktreeUi/follow",
      { sessionId },
      (value) => {
        latest = value;
        state.set(value);
        stale.set(false);
      },
      () => {
        latest = null;
        previews.remove(current);
        state.set(null);
        stale.set(true);
      },
    );
    return () => {
      close();
      if (!latest || disposed) return;
      const value = previewValue(latest, null);
      if (value) previews.save(current, value);
      else previews.remove(current);
    };
  });
  effect(() => {
    draftKey();
    refresh();
    const source = untracked(draftInfo);
    draft.set(null);
    if (!source) return;
    let live = true;
    void inspectDraft(store, source)
      .then((checkout) => {
        if (live) draft.set(checkout);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });
  async function revisit() {
    if (revisiting) {
      queued = true;
      return;
    }
    revisiting = true;
    do {
      queued = false;
      const sessionId = session();
      if (sessionId && ready())
        await store
          .requestAsync("dsh/rpc", { method: "worktreeUi/revisit", args: { sessionId } })
          .catch(() => {});
      else refresh.update((n) => n + 1);
    } while (queued && !disposed);
    revisiting = false;
  }
  effect(() => {
    const active = win ? win.state()?.focused : lifecycle() === "active";
    if (active && !focused) untracked(() => void revisit());
    focused = !!active;
  });

  // First send must wait until the Host has recorded the choice. invalidate() owns the
  // send lock after a session change, even when the user immediately switches back.
  function current(operation: NonNullable<ReturnType<typeof pending>>) {
    return (
      pending() === operation &&
      operation.sessionId === store.activeSessionId() &&
      operation.generation === store.draftGeneration()
    );
  }
  function release() {
    const operation = pending();
    if (operation && current(operation)) store.sending.set(false);
    pending.set(null);
  }
  cleanup(() => {
    disposed = true;
    previews.clear();
    release();
  });
  async function change(request: WorktreeRequest | null): Promise<RequestResult> {
    if (disposed || store.sending() || !ready() || stale()) return "failed";
    const sessionId = store.activeSessionId() ?? (request && store.createSession({}, true)?.id);
    if (!sessionId || store.syncError()) return "failed";
    const operation = { sessionId, generation: store.draftGeneration(), request };
    pending.set(operation);
    store.sending.set(true);
    try {
      await store.requestAsync("dsh/rpc", {
        method: request ? "worktreeUi/requestWorktree" : "worktreeUi/cancelWorktree",
        args: { sessionId, ...request },
      });
      return current(operation) ? "accepted" : "failed";
    } catch (error) {
      if (!current(operation)) return "failed";
      const reason = String(error);
      if (reason.includes("worktreeUi/branch-exists")) return "branch-exists";
      if (reason.includes("worktreeUi/invalid-name")) return "invalid-name";
      store.showNotice(
        "DSH",
        t(
          reason.includes("worktreeUi/session-started")
            ? "toast.worktreeStarted"
            : "toast.worktreeFailed",
        ),
        "error",
      );
      return "failed";
    } finally {
      if (pending() === operation) release();
    }
  }
  const option = computed(() => {
    if (!store.activeSessionId()) {
      const checkout = draft();
      const readonly =
        (store.draftSetup().permission ?? store.settings().defaultPermission) === "read-only";
      return checkout
        ? {
            checkout,
            blocker: readonly ? ("read-only" as const) : null,
            request: null,
            prefix: "",
            held: false,
          }
        : null;
    }
    const snapshot = state();
    if (!snapshot || snapshot.checkout.state !== "ready") return null;
    const w = snapshot.worktree;
    if (!w.editable || w.blocker === "not-git") return null;
    const operation = pending();
    return {
      checkout: snapshot.checkout.checkout,
      blocker: w.blocker,
      request: operation && current(operation) ? operation.request : w.request,
      prefix: w.namePrefix,
      held: stale() || !!w.creation,
    };
  });
  return { store, t, session, state, stale, change, option };
}
export type WorktreeSource = ReturnType<typeof worktreeSource>;
