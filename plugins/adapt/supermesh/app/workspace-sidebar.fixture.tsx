import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { SessionsDrawer } from "../../../../client/app/features/sessions/sessions-drawer";
import { createDshStore } from "../../../../client/shared/app-store";

// A real classic drawer on an isolated store, without a running plugin or signed-in host.
mount(() => {
  const snapshot = {
    runtime: { connected: false, profile: "sidebar-test" },
    settings: { lang: "zh-CN", profile: "sidebar-test", colorScheme: "system", shortcuts: {} },
    workspaces: [
      "普通项目",
      "default-workspace",
      "代理工作区",
      "这是一个为了检查超长工作区标题是否影响右侧图标对齐的项目",
    ].map((name, order) => ({
      id: `project-${order}`,
      name,
      order,
      path: `/projects/${order}`,
    })),
    sessions: [],
    folders: [],
    terminals: [],
    models: [],
    shells: [],
    remoteHosts: [],
    channels: [],
    skills: [],
    presets: [],
    permissions: [],
  };
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      const value =
        action === "settings/update" ? Object.assign(snapshot.settings, JSON.parse(args)) : null;
      return JSON.stringify({ ok: true, value });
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
  return (
    <View style={{ flex: 1, maxWidth: 300 }}>
      <SessionsDrawer
        store={store}
        rail={false}
        activePage={() => "chats"}
        computerName={() => "Test"}
        onNavigate={() => {}}
        newChat={() => store.newDraft()}
      />
      <Button
        testID="fixture-language"
        style={{ height: 44 }}
        onPress={() =>
          store.updateSettings({ lang: store.settings().lang === "zh-CN" ? "en" : "zh-CN" })
        }
      >
        <Text>中文 / English</Text>
      </Button>
    </View>
  );
});
