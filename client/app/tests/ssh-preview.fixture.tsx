import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { trackRemote } from "../features/ssh-workspace/active";
import { PreviewForm } from "../features/ssh-workspace/preview-form";
import type { Remote } from "../features/ssh-workspace/rpc";
import { Launcher } from "../features/workspace/launcher";
import type { DetailData } from "../features/workspace/parts";

mount(() => {
  const workspace = { id: "remote", path: "C:/test/dsh-nsh/ssh-projects/" + "e".repeat(64) };
  const session = signal("current");
  const closed = signal(false);
  const requests = signal<string[]>([]);
  const value = signal("");
  const busy = signal(false);
  const store = {
    activeSessionId: session,
    sessions: () => [{ id: session(), workspaceId: workspace.id }],
    workspaces: () => [workspace],
    transcript: () => ({
      sessionId: "current",
      cwd: workspace.path,
      items: [
        { role: "assistant", text: "已启动 [项目预览](http://[::1]:5173/docs/page?q=1#intro)。" },
      ],
      jobs: [],
      subagents: [],
    }),
    settings: () => ({ lang: "zh-CN" }),
    management: { plugins: () => [], bundles: () => [] },
  } as unknown as DshStore;
  const model = {
    store,
    t: (zh: string) => zh,
    data: () => ({ dispatches: [] }),
    now: Date.now,
  } as unknown as DetailData;
  cleanup(trackRemote({ id: "fixture", workspace, closed } as unknown as Remote));
  const unused = () => {
    throw Error("Unexpected workspace action");
  };
  const browse = (url: string) => requests.update((list) => [...list, url || "form"]);
  return (
    <View style={{ flex: 1, alignItems: "center" }}>
      <View style={{ width: "100%", flex: 1 }}>
        <Launcher
          model={model}
          open={unused}
          openAgent={unused}
          spawn={unused}
          browse={browse}
          localShells={false}
        />
      </View>
      <PreviewForm
        t={model.t}
        host={closed() ? undefined : "devbox"}
        value={value()}
        error=""
        busy={busy()}
        change={(v) => value.set(v)}
        open={() => {
          busy.set(true);
          browse(value());
        }}
      />
      <View style={{ flexDirection: "row" }}>
        <Button testID="disconnect" onPress={() => closed.set(true)}>
          <Text>Disconnect</Text>
        </Button>
        <Button testID="switch" onPress={() => session.set("next")}>
          <Text>Next</Text>
        </Button>
      </View>
      <Text testID="requests">{requests().join(",")}</Text>
    </View>
  );
});
