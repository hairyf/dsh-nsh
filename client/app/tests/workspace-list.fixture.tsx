import { host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { createSidebar } from "../features/sessions/sidebar-state";
import { WorkspaceList } from "../features/sessions/workspace-list";

mount(() => {
  const sessions = Array.from({ length: host.params.longHistory ? 246 : 9 }, (_, i) => ({
    id: String(i),
    title: "Chat " + i,
    updatedAt: 1000 - i,
    state: "idle",
    preview: "",
    workspaceId: i < 2 ? "project" : null,
  }));
  const deviceScope = signal("local");
  const store = {
    deviceScope,
    settings: () => ({ lang: "en", profile: "workspace-motion" }),
    sessions: () => sessions,
    remoteHosts: () => [],
    workspaces: () => [
      { id: "project", name: "Project", path: "/project", order: 0 },
      { id: "empty", name: "Empty", path: "/empty", order: 1 },
    ],
    folders: () => [{ id: "folder", name: "Folder", sessionIds: ["3"] }],
    activeSessionId: () => null,
    engineReady: () => false,
  } as unknown as DshStore;
  const sidebar = createSidebar({
    store,
    activePage: () => "chats",
    computerName: () => "Test",
    onNavigate: () => {},
  });
  sidebar.setOptions({ hideOtherWorkspaces: false });
  return (
    <View style={{ flex: 1 }}>
      <WorkspaceList sidebar={sidebar} />
      <If when={host.params.switchDevice}>
        <Button
          testID="switch-device"
          onPress={() => deviceScope.update((id) => (id === "local" ? "remote" : "local"))}
        >
          <Text>Switch</Text>
        </Button>
      </If>
    </View>
  );
});
