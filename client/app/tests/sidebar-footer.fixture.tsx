import { host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { SidebarPluginItem } from "../../inject/app-types";
import type { DshStore } from "../../shared/app-store";
import { tr } from "../../shared/i18n-catalog";
import { AccountFooter } from "../features/sessions/account-footer";
import type { AppPage } from "../types/navigation";

mount(() => {
  const page = signal<AppPage>("chats");
  const entries: SidebarPluginItem[] = [
    { id: "alpha", page: "plugin:alpha", label: "Alpha", icon: "puzzle" },
    { id: "beta", page: "plugin:beta", label: "Beta", icon: "chat" },
  ];
  const items = signal(entries.slice(0, 1));
  const store = {
    runtime: () => ({ connected: true }),
    deviceScope: () => "footer",
    starting: () => false,
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1, justifyContent: "flex-end" }}>
      <Button testID="toggle-plugin" onPress={() => items.set(items().length === 1 ? entries : entries.slice(0, 1))}>
        <Text>Toggle Beta</Text>
      </Button>
      <Text testID="page">{page()}</Text>
      <AccountFooter
        sidebar={{ store, navigate: page.set, text: key => tr("en", key), t: (_, en) => en }}
        items={items} rail={!!host.params.rail} computerName={() => "Computer"} activePage={page}
      />
    </View>
  );
});
