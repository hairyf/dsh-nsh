import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { EditProject } from "../features/sessions/edit-project";
import type { Sidebar } from "../features/sessions/sidebar-state";
import { createWorkspaceCreator } from "../features/sessions/workspace-creator-state";
import { WorkspaceCreatorModal } from "../features/sessions/workspace-creator-modal";

mount(() => {
  const scope = signal('["local","","default"]');
  const calls = signal(0);
  const project = {
    path: "/projects",
    name: "Projects",
    id: "p",
    environmentId: "env",
    directories: ["/projects", "/work"],
  };
  const saved = signal("");
  const created = new Set<string>();
  let failRegistration = true;
  const store = {
    overlay: signal(null),
    settings: () => ({ lang: "en" }),
    runtime: () => ({ connected: true }), engineReady: () => true, deviceScope: scope,
    transcript: () => ({ cwd: "/projects" }),
    workspaces: signal([project]),
    async requestAsync(
      action: string,
      args: { name: string; cwd: string; method: string; args: { request: { resources: { path: string }[] } } },
    ) {
      if (action === "workspaces/createProjectFolder") {
        if (args.name === "existing" || created.has(args.name)) throw new Error("files/exists");
        created.add(args.name);
        return { path: "/home/dev/DSH/Projects/" + args.name };
      }
      if (action === "workspaces/list") return [project];
      if (args.method === "workspace/checkResources") return { unavailable: [] };
      if (args.method === "workspace/updateEnvironment") {
        project.directories = args.args.request.resources.map((item) => item.path);
        saved.set(project.directories.join("|"));
        return {};
      }
      calls.update(n => n + 1);
      if (action !== "files/list") throw Error(action);
      if (args.cwd === "/") return [{ name: "work", path: "/work", isDir: true }];
      return args.cwd === "/projects" ? ["alpha", "beta", ".hidden", "a.txt"].map(name => ({
        name, path: args.cwd + "/" + name, isDir: name !== "a.txt",
      })) : [];
    },
    async callAsync(action: string, args: { path: string; name: string }) {
      if (action !== "workspaces/create") throw Error(action);
      if (failRegistration) {
        failRegistration = false;
        saved.set("Retry");
        return null;
      }
      return { ...args, id: "new" };
    },
  } as unknown as DshStore;
  const sidebar = {
    store,
    t: (_zh: string, en: string) => en,
    editingProject: signal(null),
  } as unknown as Sidebar;
  const creator = createWorkspaceCreator(store, ws => saved.set("Opened " + ws.path));
  return (
    <View>
      <Button testID="open" onPress={creator.openModal}>
        <Text>Open</Text>
      </Button>
      <Button testID="remote" onPress={() => scope.set('["remote","computer","default"]')}>
        <Text>Remote</Text>
      </Button>
      <Button testID="edit" onPress={() => sidebar.editingProject.set(store.workspaces()[0])}>
        <Text>Edit</Text>
      </Button>
      <Text>{saved()}</Text>
      <Text testID="workspace-overlay">{store.overlay() ?? ""}</Text>
      <If when={sidebar.editingProject()}>
        <EditProject sidebar={sidebar} />
      </If>
      <Text>{`requests: ${calls()}`}</Text>
      <If when={creator.open()}>
        <WorkspaceCreatorModal creator={creator} />
      </If>
    </View>
  );
});
