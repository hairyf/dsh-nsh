import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { createWorkspaceCreator } from "../features/sessions/workspace-creator-state";
import { WorkspaceCreatorModal } from "../features/sessions/workspace-creator-modal";

mount(() => {
  const scope = signal('["local","","default"]');
  const calls = signal(0);
  const store = {
    settings: () => ({ lang: "en" }),
    runtime: () => ({ connected: true }), engineReady: () => true, deviceScope: scope,
    transcript: () => ({ cwd: "/projects" }),
    workspaces: signal([{ path: "/projects", name: "Projects", id: "p" }]),
    async requestAsync(action: string, args: { cwd: string }) {
      calls.update(n => n + 1);
      if (action !== "files/list") throw Error(action);
      if (args.cwd === "/") return [{ name: "work", path: "/work", isDir: true }];
      return args.cwd === "/projects" ? ["alpha", "beta", ".hidden", "a.txt"].map(name => ({
        name, path: args.cwd + "/" + name, isDir: name !== "a.txt",
      })) : [];
    },
  } as unknown as DshStore;
  const creator = createWorkspaceCreator(store, () => {});
  return <View>
    <Button testID="open" onPress={creator.openModal}><Text>Open</Text></Button>
    <Button testID="remote" onPress={() => scope.set('["remote","computer","default"]')}><Text>Remote</Text></Button>
    <Text>{`requests: ${calls()}`}</Text>
    <If when={creator.open()}><WorkspaceCreatorModal creator={creator} /></If>
  </View>;
});
