import { keymap, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { forgeMeta } from "../../meta";
import { WorktreeDock } from "./index";
import type { Worktree, WorktreeState } from "./model";
import { WorktreeSettings } from "./settings";

interface Rpc {
  id: string;
  method: string;
  args: {
    sessionId: string;
    name: string | null;
    from: string | null;
    fetch: boolean;
    expectedRevision: number;
    revision: number | null;
    ops: { value: boolean }[];
  };
}

mount(() => {
  const panel = signal(true);
  const settings = signal(false);
  const connected = signal(true);
  const activeSessionId = signal<string | null>(null);
  const syncing = signal(false);
  const sending = signal(false);
  const last = signal("");
  const closed = signal(0);
  const archived = signal(false);
  const cleanupResult = signal("");
  const rows = [
    ["worktree", "@deepseek-ai/dsh-experimental-worktree"],
    ["worktree-ui", "@deepseek-ai/dsh-client-ui-worktree"],
  ].map(([rowId, moduleName]) => ({ rowId, moduleName, entryId: "include:" + rowId }));
  let generation = 0;
  let recording = false;
  let held: (() => void) | undefined;
  let failure = false;
  let refuse = false;
  let unreadable = false;
  let serial = 0;
  let worktree: Worktree = {
    editable: true,
    blocker: null,
    namePrefix: "dsh/",
    request: null,
    creation: null,
    failure: null,
    waiting: null,
    created: null,
    missing: null,
    restoration: null,
  };
  let config = { ns: "worktree", revision: 1, value: { retainOnArchive: false } };
  const main = { name: "main", ref: "refs/heads/main" };
  const stream = new Map<string, { dirty: boolean; resolve?: () => void }>();
  function publish(change: Partial<Worktree>) {
    worktree = { ...worktree, ...change };
    for (const read of stream.values()) {
      read.dirty = true;
      read.resolve?.();
    }
  }
  const attempt = {
    branch: "dsh/sample",
    from: "refs/remotes/origin/main",
    phase: "prepare" as const,
    fetch: true,
  };
  const store = {
    management: {
      bundles: () => [
        {
          name: forgeMeta.packageName,
          installed: false,
          enabled: true,
          availability: "installation",
          rows,
        },
      ],
      plugins: () =>
        rows.map((row) => ({
          ...row,
          fiberPhase: "active",
          enabled: row.rowId !== "worktree-ui" || panel(),
        })),
    },
    settings: () => ({ lang: "en", defaultPermission: "workspace-write" }),
    draftSetup: () => ({}),
    transcript: () => ({ cwd: "/repo" }),
    workspaces: () => [{ id: "project", path: "/repo" }],
    sessions: () => [
      { id: "sample", backend: "dsh", workspaceId: "project", cwd: "/repo", archived: archived() },
    ],
    deviceScope: () => '["remote","device","web"]',
    runtime: () => ({ connected: connected(), dshPid: 42 }),
    engineReady: connected,
    activeSessionId,
    sending,
    draftGeneration: () => generation,
    syncing,
    syncError: () => "",
    createSession: (_: unknown, carry: boolean) => {
      if (!carry) throw Error("Draft lost");
      generation++;
      activeSessionId.set("new");
      return { id: "new" };
    },
    showNotice: (_: string, detail: string) => last.set(detail),
    requestAsync: async (action: string, { id, method, args }: Rpc) => {
      if (action === "dsh/streamOpen" && method === "worktreeUi/follow") {
        stream.set(String(++serial), { dirty: true });
        return String(serial);
      }
      if (action === "dsh/streamClose") {
        stream.get(id)?.resolve?.();
        stream.delete(id);
        closed.update((n) => n + 1);
        return;
      }
      if (action === "dsh/streamRead") {
        const read = stream.get(id)!;
        if (!read.dirty)
          await new Promise<void>((resolve) => {
            read.resolve = resolve;
          });
        read.dirty = false;
        const state: WorktreeState = {
          directory: "/repo",
          checkout: { state: "ready", checkout: { branch: "main", commit: null } },
          worktree,
        };
        return { items: [state] };
      }
      if (action !== "dsh/rpc") throw Error(action);
      if (method === "workspaceFiles/read") return { text: "ref: refs/heads/main" };
      if (method === "settings/describe") return { writable: true, namespaces: [config] };
      if (method === "settings/mutate") {
        if (args.expectedRevision !== config.revision) throw Error("revision");
        if (failure) {
          failure = false;
          config = { ...config, revision: config.revision + 1 };
          throw Error("conflict");
        }
        config = {
          ...config,
          revision: config.revision + 1,
          value: { retainOnArchive: args.ops[0].value },
        };
        last.set("Saved revision " + config.revision);
        return config;
      }
      if (!args.sessionId) throw Error("Missing session");
      if (method === "worktreeUi/worktreeCleanup" && args.sessionId === "sample") {
        if (args.revision === null) return { revision: 7, status: "scheduled" };
        if (args.revision !== 7) throw Error("Unexpected cleanup revision");
        const status = failure ? "failed" : "removed";
        cleanupResult.set("Cleanup " + status);
        return { revision: 8, status };
      }
      if (method === "worktreeUi/worktreeBases") {
        if (unreadable) {
          unreadable = false;
          throw Error("unavailable");
        }
        return {
          current: main,
          defaults: [{ ref: "refs/remotes/origin/main", name: "origin/main", remote: "origin" }],
          local: [{ ref: "refs/heads/release", name: "release" }],
          remotes: [
            {
              name: "origin",
              repository: "sample/demo",
              branches: [{ name: "origin/dev", ref: "refs/remotes/origin/dev" }],
            },
          ],
        };
      }
      if (method === "worktreeUi/requestWorktree" || method === "worktreeUi/cancelWorktree") {
        if (recording)
          await new Promise<void>((resolve) => {
            held = resolve;
          });
        if (refuse) {
          refuse = false;
          throw Error("worktreeUi/branch-exists");
        }
        if (failure) {
          failure = false;
          throw Error("worktreeUi/session-started");
        }
        const request =
          method === "worktreeUi/requestWorktree" ? { name: args.name, from: args.from } : null;
        publish({ request, failure: null, waiting: request ? worktree.waiting : null });
        last.set(request ? String(request.from) + " " + String(request.name) : "Withdrawn");
        return;
      }
      if (method === "worktreeUi/stopCreation") publish({ creation: null, waiting: "creation" });
      if (method === "worktreeUi/retryWorktree")
        publish({ failure: null, creation: { ...attempt, fetch: args.fetch, held: true } });
      if (method === "worktreeUi/restoreWorktree" || method === "worktreeUi/continueInProject") {
        if (failure) {
          failure = false;
          throw Error("Restore unavailable");
        }
        publish({ missing: null, waiting: null });
      }
      last.set(method);
    },
  } as unknown as DshStore;
  keymap.bind(
    {
      "mod+shift+o": () => settings.set(!settings()),
      "mod+shift+a": () => archived.set(!archived()),
      "mod+shift+f": () => {
        failure = true;
      },
      "mod+shift+x": () => {
        refuse = true;
      },
      "mod+shift+b": () => {
        unreadable = true;
      },
      "mod+shift+d": () => panel.set(!panel()),
      "mod+shift+1": () => {
        syncing.set(true);
        activeSessionId.set("new");
      },
      "mod+shift+2": () => {
        syncing.set(true);
        activeSessionId.set("other");
      },
      "mod+shift+3": () => syncing.set(false),
      "mod+shift+w": () => {
        recording = true;
      },
      "mod+shift+u": () => {
        recording = false;
        held?.();
      },
      "mod+shift+s": () => {
        generation++;
        activeSessionId.set("other");
        sending.set(true);
      },
      "mod+shift+r": () => publish({ blocker: "read-only" }),
      "mod+shift+c": () => publish({ editable: false, creation: { ...attempt, held: true } }),
      "mod+shift+n": () =>
        publish({
          editable: false,
          creation: null,
          failure: { ...attempt, message: "Conflict", exists: true },
          request: { name: attempt.branch, from: attempt.from },
          waiting: "creation",
        }),
      "mod+shift+m": () =>
        publish({
          editable: false,
          creation: null,
          created: { branch: "dsh/sample" },
          failure: null,
          missing: { branchExists: true },
          waiting: "restoration",
        }),
    },
    { when: "always", overFocused: true },
  );
  return (
    <View style={{ flex: 1, justifyContent: "center", padding: 12, gap: 8 }}>
      <If when={settings()} else={<WorktreeDock store={store} />}>
        <WorktreeSettings store={store} />
      </If>
      <Text testID="worktree-result">{last()}</Text>
      <If when={cleanupResult()}>
        <Text>{cleanupResult()}</Text>
      </If>
      <Text>{sending() ? "Sending" : "Idle"}</Text>
      <Text>{"Closed " + closed()}</Text>
    </View>
  );
});
