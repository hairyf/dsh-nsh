import { host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { appPlugins } from "../../inject/app";
import type { AppPluginAdapter } from "../../inject/app-types";
import { createDshStore } from "../../shared/app-store";
import { SidebarHeader } from "../features/sessions/sidebar-header";
import type { AppPage } from "../types/navigation";

mount(() => {
  const title = { zh: "测试入口", en: "Test action" };
  const sample: AppPluginAdapter = {
    meta: { id: "sample", packageName: "sample", icon: "puzzle", title, description: title },
    mountPoints: ["app.sidebar"],
    sidebarItem: t => ({ id: "sample", page: "plugin:sample", icon: "puzzle", label: t(title.zh, title.en) }),
  };
  (appPlugins as AppPluginAdapter[]).push(sample);
  const store = createDshStore(new Backend());
  const page = signal<AppPage>(host.params.classic ? "chats" : "schedules");
  const toggle = () => store.management.plugins.update(rows => rows.length ? [] : [
    { entryId: "sample", moduleName: "sample", enabled: true, fiberPhase: "active" },
  ]);
  return <View style={{ flex: 1 }}>
    {/* A hot-reloaded child can receive an already mounted caller's original props. */}
    <SidebarHeader store={store} rail={!!host.params.rail} activePage={page} navigate={to => page.set(to)}
      classic={host.params.classic ? { newChat: () => page.set("chats"), plugins: () => page.set("plugins") } : undefined} />
    <Button testID="toggle" onPress={toggle}><Text>Toggle</Text></Button>
    <If when={host.params.classic}>
      <Button testID="remote" onPress={() => store.activateDevice("second")}><Text>Remote</Text></Button>
      <Button testID="local" onPress={() => store.activateDevice(null)}><Text>Local</Text></Button>
    </If>
    <Text testID="page">{page()}</Text>
  </View>;
});
