import { host, mount, signal, View, Text } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { Remote } from "../features/ssh-workspace/rpc";
import { trackRemote } from "../features/ssh-workspace/active";
import { Review } from "../features/review";

mount(() => {
  const path = "C:/test/dsh-nsh/ssh-projects/" + "a".repeat(64);
  const workspace = { id: "remote", path, name: "SSH · project · /repo" };
  // Keep the transcript on the previous local cwd to exercise the interval
  // before a newly selected SSH session's transcript has arrived.
  const session = signal("local");
  const active = signal(true);
  const requests = signal<string[]>([]);
  const store = {
    deviceScope: () => "fixture",
    transcript: () => ({ cwd: "/local", changes: [], running: false }),
    activeSessionId: session,
    sessions: () => [{ id: "remote", workspaceId: workspace.id, cwd: path }],
    workspaces: () => [workspace],
    draftComments: () => [],
    quotedText: signal(""),
    requestAsync: async (action: string, args: { cwd: string }) => {
      requests.update((items) => [...items, "local:" + args.cwd]);
      if (args.cwd !== "/local" || action !== "git/review") throw Error("unexpected local action");
      if (host.params.failure) throw Error("Git failed (exit code: 128): permission denied");
      if (host.params.nonRepo && requests().length === 1)
        return { root: "/local", isRepo: false, branch: "", fingerprint: "", files: [] };
      return { root: "/local", branch: "main", fingerprint: "fixture", files: [] };
    },
  } as unknown as DshStore;
  const patches: Record<string, [string, string]> = {
    "mixed.txt": [
      "diff --git a/mixed.txt b/mixed.txt\n@@ -1 +1 @@\n-before\n+staged\n",
      "diff --git a/mixed.txt b/mixed.txt\n@@ -1 +1 @@\n-staged\n+working\n",
    ],
    "gone.txt": ["@@ -1 +0,0 @@\n-removed\n", ""],
    "untracked.txt": ["", "@@ -0,0 +1,2 @@\n+added\n+another\n"],
  };
  const connect = (id: string) =>
    trackRemote({
      id,
      workspace,
      root: "/repo",
      closed: () => false,
      async call(op: string, args: { path?: string; scope?: string }) {
        await Promise.resolve();
        requests.update((items) => [...items, [id, op, args.path].filter(Boolean).join(":")]);
        if (op === "git" && host.params.nonRepo)
          return { isRepo: false, scoped: true, branch: "", truncated: false, changes: [] };
        if (op === "git")
          return {
            isRepo: true,
            scoped: true,
            branch: "main",
            truncated: false,
            changes: [
              { path: "mixed.txt", status: "MM" },
              { path: "gone.txt", status: "D " },
              { path: "untracked.txt", status: "??" },
            ],
          };
        if (op === "diff" && args.path) {
          const [index, worktree] = patches[args.path];
          const staged = args.scope === "unstaged" ? "" : index;
          const unstaged = args.scope === "staged" ? "" : worktree;
          return { text: staged + unstaged, stagedLength: staged.length, truncated: false };
        }
        throw Error("unexpected SSH operation");
      },
    } as unknown as Remote);
  const disconnect = connect("initial");
  return (
    <View style={{ flex: 1 }}>
      <Review
        active={active()}
        model={{
          store,
          t: (cn) => cn,
          data: () => {
            throw Error("unexpected transcript read");
          },
          now: Date.now,
        }}
        onQuote={() => {}}
      />
      <View style={{ flexDirection: "row" }}>
        <Button testID="remote" onPress={() => session.set("remote")}>
          <Text>Remote</Text>
        </Button>
        <Button testID="close" onPress={disconnect}>
          <Text>Close</Text>
        </Button>
        <Button
          testID="connect"
          onPress={() => {
            connect("new");
          }}
        >
          <Text>Connect</Text>
        </Button>
        <Button testID="local" onPress={() => session.set("local")}>
          <Text>Local</Text>
        </Button>
        <If when={host.params.nonRepo}>
          <Button testID="toggle-review" onPress={() => active.set(!active())}>
            <Text>Tab</Text>
          </Button>
        </If>
      </View>
      <Text testID="log">{requests().join(",")}</Text>
    </View>
  );
});
