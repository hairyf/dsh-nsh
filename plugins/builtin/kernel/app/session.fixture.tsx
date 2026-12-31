import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { mount, signal, View } from "nsh";
import { WorkspaceList } from "../../../../client/app/features/sessions/workspace-list";
import type { Sidebar } from "../../../../client/app/features/sessions/sidebar-state";
import { thirdKernelMeta } from "../meta";

mount(() => {
  const enabled = signal(true);
  const provider = signal<string | undefined>(undefined);
  const history = signal("third-kernel-codex");
  const now = Date.now();
  const sidebar = {
    store: {
      extensions: { kernel: { generation: () => 0, invalidate() {} } },
      management: {
        bundles: () => [{ name: thirdKernelMeta.packageName, installed: true, enabled: enabled() }],
        plugins: () => [],
      },
      engineReady: () => true,
      deviceScope: () => "local",
      runtime: () => ({ dshPid: 1 }),
      folders: () => [],
      sessionProvider: (id: string) => (id === "history" ? provider() : undefined),
      settings: () => ({ lang: "en" }),
    },
    t: (_zh: string, en: string) => en,
    now: () => now,
    searching: () => false,
    selected: () => false,
    archiving: () => null,
    query: () => "",
    select(id: string) {
      if (id === "history") history.set("third-kernel-claude");
      if (id === "plain") provider.set("native");
      if (id === "nested") enabled.set(!enabled());
    },
    rows: () =>
      ["plain", "history", "nested", "running", "unread", "archived", "blank"].map((id) => ({
        kind: "session",
        key: id,
        nested: id === "nested",
        session: {
          id,
          title: id,
          state: id === "running" ? "running" : "idle",
          archived: id === "archived",
          unread: id === "unread",
          updatedAt: now - 7200000,
          projectionValues:
            id === "plain"
              ? undefined
              : {
                  modelProvider: id === "history" ? history() : "third-kernel-agy",
                  blank: id === "blank",
                },
        },
      })),
  } as unknown as Sidebar;
  startBuiltins(sidebar.store, [{ metadata, ...plugin }]);
  return (
    <View style={{ width: 260, height: 350 }}>
      <WorkspaceList sidebar={sidebar} />
    </View>
  );
});
