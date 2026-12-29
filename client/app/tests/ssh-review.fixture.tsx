import { mount, signal, View, Text } from "nsh";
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
  const requests = signal<string[]>([]);
  const store = {
    transcript: () => ({ cwd: "/local", changes: [], running: false }),
    activeSessionId: session,
    sessions: () => [{ id: "remote", workspaceId: workspace.id, cwd: path }],
    workspaces: () => [workspace],
    draftComments: () => [],
    quotedText: signal(""),
    requestAsync: async (action: string, args: { cwd: string }) => {
      requests.update((items) => [...items, "local:" + args.cwd]);
      if (args.cwd !== "/local" || action !== "git/review") throw Error("unexpected local action");
      return { root: "/local", branch: "main", fingerprint: "fixture", files: [] };
    },
  } as unknown as DshStore;
  const patches: Record<string, string> = {
    "mixed.txt":
      "diff --git a/mixed.txt b/mixed.txt\n@@ -1 +1 @@\n-before\n+staged\n" +
      "diff --git a/mixed.txt b/mixed.txt\n@@ -1 +1 @@\n-staged\n+working\n",
    "untracked.txt": "@@ -0,0 +1,2 @@\n+added\n+another\n",
  };
  let staged = true,
    unstaged = true,
    committed = false,
    revision = 0;
  const connect = (id: string) =>
    trackRemote({
      id,
      workspace,
      root: "/repo",
      closed: () => false,
      async call(
        op: string,
        args: {
          path?: string;
          expected?: string;
          scope?: string;
          stage?: boolean;
          message?: string;
          confirmed?: boolean;
          target?: { remote: string; branch: string };
        },
      ) {
        await Promise.resolve();
        requests.update((items) => [...items, [id, op, args.path].filter(Boolean).join(":")]);
        if (op === "git")
          return {
            isRepo: true,
            branch: "main",
            truncated: false,
            writable: true,
            fingerprint: String(revision),
            head: committed ? "fedcba987654321" : "1234567890abcde",
            push: { remote: "origin", branch: "main" },
            changes: [
              ...(staged || unstaged
                ? [
                    {
                      path: "mixed.txt",
                      status: staged && unstaged ? "MM" : "M",
                      staged,
                      unstaged,
                      discardable: unstaged,
                    },
                  ]
                : []),
              {
                path: "untracked.txt",
                status: "??",
                staged: false,
                unstaged: true,
                discardable: false,
              },
            ],
          };
        if (op === "diff" && args.path) {
          let text = patches[args.path];
          if (args.path === "mixed.txt") {
            const second = text.indexOf("\ndiff --git ") + 1;
            if (args.scope === "staged" || !unstaged) text = text.slice(0, second);
            else if (args.scope === "unstaged" || !staged) text = text.slice(second);
          }
          return { text, truncated: false };
        }
        if (args.expected !== String(revision)) throw Error("conflict: stale review");
        revision++;
        if (op === "gitStage" && args.path === "mixed.txt") {
          staged = !!args.stage;
          unstaged = !staged;
          return {};
        }
        if (op === "gitDiscard" && args.path === "mixed.txt" && args.confirmed) {
          unstaged = false;
          return {};
        }
        if (op === "gitCommit" && staged && args.message === "Save staged changes") {
          staged = false;
          committed = true;
          return { hash: "fedcba987654321" };
        }
        if (
          op === "gitPush" &&
          committed &&
          args.target?.remote === "origin" &&
          args.target.branch === "main"
        )
          return {};
        throw Error("unexpected SSH operation");
      },
    } as unknown as Remote);
  const disconnect = connect("initial");
  return (
    <View style={{ flex: 1 }}>
      <Review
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
      </View>
      <Text testID="log" style={{ numberOfLines: 1 }}>
        {requests().join(",")}
      </Text>
    </View>
  );
});
