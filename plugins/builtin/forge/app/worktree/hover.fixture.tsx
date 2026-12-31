import { startBuiltins } from "../../../../../client/inject/builtins";
import { metadata } from "../../meta";
import * as plugin from "../../apply";
import { keymap, mount, signal, View } from "nsh";
import { WorkspaceList } from "../../../../../client/app/features/sessions/workspace-list";
import type { Sidebar } from "../../../../../client/app/features/sessions/sidebar-state";
import { forgeMeta } from "../../meta";

mount(() => {
  const enabled = signal(true);
  const from = signal<string | null>("refs/remotes/origin/main");
  const inWorktree = signal(true);
  const rows = ["worktree", "worktree-ui"].map((rowId) => ({ rowId, entryId: "include:" + rowId }));
  const sidebar = {
    store: {
      management: {
        bundles: () => [{ name: forgeMeta.packageName, enabled: true, rows }],
        plugins: () =>
          rows.map((row) => ({
            ...row,
            fiberPhase: "active",
            enabled: row.rowId === "worktree" || enabled(),
          })),
      },
      engineReady: () => true,
      deviceScope: () => "local",
      runtime: () => ({ dshPid: 1 }),
      folders: () => [],
      settings: () => ({ lang: "en" }),
    },
    t: (_zh: string, en: string) => en,
    now: Date.now,
    searching: () => false,
    selected: () => false,
    archiving: () => null,
    query: () => "",
    rows: () =>
      ["topic", "other"].map((id) => ({
        kind: "session",
        key: id,
        session: {
          id,
          title: id,
          backend: "dsh",
          state: "idle",
          projectionValues:
            id === "topic"
              ? {
                  sessionWorktree: inWorktree()
                    ? { branch: "dsh/topic", from: from(), baseCommit: "abcdef0123456" }
                    : null,
                }
              : undefined,
        },
      })),
  } as unknown as Sidebar;
  startBuiltins(sidebar.store, [{ metadata, ...plugin }]);
  keymap.bind(
    {
      "mod+shift+d": () => enabled.set(!enabled()),
      "mod+shift+b": () => from.set(null),
      "mod+shift+l": () => inWorktree.set(!inWorktree()),
    },
    { when: "always", overFocused: true },
  );
  return (
    <View style={{ width: 260, height: 350 }}>
      <WorkspaceList sidebar={sidebar} />
    </View>
  );
});
