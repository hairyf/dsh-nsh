import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { appPlugins } from "../../../plugins/adapt/app";
import type { AppPluginAdapter } from "../../../plugins/adapt/types";
import { createDshStore } from "../../shared/app-store";
import { SidebarHeader, type SidebarDestination } from "../features/sessions/sidebar-header";

mount(() => {
  const title = { zh: "测试入口", en: "Test action" };
  const sample: AppPluginAdapter = {
    meta: { id: "sample", packageName: "sample", icon: "puzzle", title, description: title },
    mountPoints: ["app.sidebar"],
    sidebarItem: t => ({ id: "sample", page: "plugin:sample", icon: "puzzle", label: t(title.zh, title.en) }),
  };
  (appPlugins as AppPluginAdapter[]).push(sample);
  const store = createDshStore(new Backend());
  const page = signal<SidebarDestination>("schedules");
  const toggle = () => store.management.plugins.update(rows => rows.length ? [] : [
    { entryId: "sample", moduleName: "sample", enabled: true, fiberPhase: "active" },
  ]);
  return <View style={{ flex: 1 }}>
    {/* A hot-reloaded child can receive an already mounted caller's original props. */}
    <SidebarHeader store={store} rail={false} activePage={page} navigate={to => page.set(to)} />
    <Button testID="toggle" onPress={toggle}><Text>Toggle</Text></Button>
    <Text testID="page">{page()}</Text>
  </View>;
});
