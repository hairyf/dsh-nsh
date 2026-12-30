import { cleanup, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../../../client/shared/app-store";
import { trackRemote } from "../../../../client/app/features/ssh-workspace/active";
import { PreviewForm } from "../../../../client/app/features/ssh-workspace/preview-form";
import type { Remote } from "../../../../client/app/features/ssh-workspace/rpc";
import { Launcher } from "../../../../client/app/features/workspace/launcher";
import type { DetailData } from "../../../../client/app/features/workspace/parts";

mount(() => {
  const workspace = { id: "remote", path: "C:/test/dsh-nsh/ssh-projects/" + "e".repeat(64) };
  const session = signal("current");
  const closed = signal(false);
  const execHostEnabled = signal(true);
  const message = signal("预览地址：http://localhost:5173/");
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
      items: [{ role: "assistant", text: message() }],
      jobs: [],
      subagents: [],
    }),
    settings: () => ({ lang: "zh-CN" }),
    management: {
      bundles: () => [
        {
          name: "@deepseek-ai/dsh-client-ui-exec-host",
          enabled: execHostEnabled(),
          installed: true,
          official: true,
          removable: false,
          availability: "ready",
          rows: [
            {
              rowId: "exec-host",
              entryId: "entry-exec-host",
              moduleName: "@deepseek-ai/dsh-client-ui-exec-host",
              enabled: execHostEnabled(),
            },
          ],
        },
      ],
      plugins: () => [
        {
          entryId: "entry-exec-host",
          moduleName: "@deepseek-ai/dsh-client-ui-exec-host",
          enabled: execHostEnabled(),
          fiberPhase: execHostEnabled() ? "active" : "inactive",
        },
      ],
    },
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
        <Button testID="ipv6" onPress={() => message.set("服务地址：http://[::1]:8080")}>
          <Text>IPv6</Text>
        </Button>
        <Button testID="toggle-exec" onPress={() => execHostEnabled.update((v) => !v)}>
          <Text>ToggleExec</Text>
        </Button>
      </View>
      <Text testID="requests">{requests().join(",")}</Text>
    </View>
  );
});
