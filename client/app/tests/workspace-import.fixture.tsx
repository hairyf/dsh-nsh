import { mount, signal, Text, View } from "nsh";
import { backdrop, colors, dialogCard, terminal } from "../../components/gallery-ui";
import { Dialog } from "../../components/native/dialog";
import { WorkspaceImport } from "../../components/native/workspace-import";
import type { DshStore } from "../../shared/app-store";

mount(() => {
  const open = signal(true);
  const applied = signal<unknown[]>([]);
  const store = {
    settings: () => ({ lang: "zh-CN" }),
    runtime: () => ({ connected: true }),
    deviceScope: () => JSON.stringify(["local", null, "test"]),
    pairedComputers: () => [],
    engineReady: () => true,
    refreshBootstrap() {},
    showNotice() {},
    async requestAsync(action: string, params: unknown) {
      if (action === "workspaceImport/preview") {
        return {
          token: "p",
          source: "C:/Users/Dev/.dsh",
          workspaces: [
            {
              name: "贪吃蛇",
              path: "E:/Projects/snake",
              missing: false,
              sessionCount: 2,
            },
            { name: "个人博客", path: "E:/Projects/blog", missing: false, sessionCount: 0 },
            { name: "旧版网站", path: "E:/Archive/site", missing: true, sessionCount: 0 },
          ],
        };
      }
      if (action !== "workspaceImport/apply") throw Error(action);
      applied.update((calls) => [...calls, params]);
      return { workspaces: 1, sessions: 2, failed: 0 };
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1, backgroundColor: colors.inset }}>
      <If when={open()} else={<Text testID="import-result">{JSON.stringify(applied())}</Text>}>
        <If
          when={terminal}
          else={
            <Dialog
              open
              backdropStyle={backdrop()}
              style={{ ...dialogCard(540), maxWidth: "92%", maxHeight: "88%" }}
            >
              <WorkspaceImport store={store} onClose={() => open.set(false)} />
            </Dialog>
          }
        >
          <View class="absolute inset-0 border border-foreground bg-background px-2">
            <WorkspaceImport store={store} onClose={() => open.set(false)} />
          </View>
        </If>
      </If>
    </View>
  );
});
