import { mount, platform, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../../client/shared/app-store";
import { showAppNotice } from "../../../../../client/app/ui/notice-toast";
import { Shell } from "../../../../../client/app/shell/shell";
import { modeInventory } from "../../shared/mode-inventory";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = 'en';
  snapshot.settings.notificationsEnabled = true;
  const inventory = modeInventory(true);
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      const value = action === 'plugins/list' ? inventory.plugins : action === 'plugins/bundles' ? inventory.bundles : null;
      return JSON.stringify({ok:true,value});
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  const finish = () => {
    const row = {
      id: "finished",
      title: "Background job",
      cwd: null,
      workspaceId: null,
      folderId: null,
      parentSessionId: null,
      backend: "dsh",
      model: null,
      effort: null,
      permission: "workspace-write",
      preset: "standard",
      unread: false,
      pinned: false,
      archived: false,
      messageCount: 1,
      updatedAt: 11,
      createdAt: 10,
      preview: "",
      heldByPid: null,
    };
    store.replaceSessions([{ ...row, state: "running" }]);
    store.replaceSessions([{ ...row, state: "idle", updatedAt: 12 }]);
  };
  // Keep the test controls opposite the toast so a second notice can replace it.
  return (
    <View style={{ flex: 1, flexDirection: platform.desktop ? "column" : "column-reverse" }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          testID="success"
          onPress={() => showAppNotice("Saved", "Changes applied", "success")}
        >
          <Text>Save</Text>
        </Button>
        <Button testID="info" onPress={() => store.showNotice("Status", "Ready", "info")}>
          <Text>Info</Text>
        </Button>
        <Button
          testID="error"
          onPress={() => store.showNotice("Plugin", "Operation failed", "error")}
        >
          <Text>Error</Text>
        </Button>
        <Button
          testID="warn"
          onPress={() => store.showNotice("Preview", "Playback failed", "warning")}
        >
          <Text>Warn</Text>
        </Button>
        <Button
          testID="popup"
          onPress={() => {
            store.overlay.set("help");
            queueMicrotask(() => store.showNotice("Dialog", "Popup failed", "error"));
          }}
        >
          <Text>Dialog</Text>
        </Button>
      </View>
      <Button testID="finish" onPress={finish}>
        <Text>{store.activeSessionId() === "finished" ? "Opened job" : "Finish job"}</Text>
      </Button>
      <Shell store={store} />
    </View>
  );
});
