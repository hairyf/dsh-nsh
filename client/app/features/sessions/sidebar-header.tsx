import { viewport as windowSize } from "../../../components/native/zoom";
import { computed, Scroll, View } from "nsh";
import { getSidebarPluginItems } from "../../../../plugins/adapt/app";
import type { SidebarPluginItem } from "../../../../plugins/adapt/types";
import { colors } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import { tr } from "../../../shared/i18n-catalog";
import { translator } from "../../pages/layout";
import { ModeMenu, type Modes } from "../../shell/modes";
import type { AppPage } from "../../types/navigation";
import { SidebarItem, sidebarItemHeight } from "./sidebar-item";

export type SidebarDestination = "schedules" | SidebarPluginItem["page"];

// Modes own their conversation list and management entry. Only the classic shell
// supplies the two extra actions; all other destinations come from the host.
export function SidebarHeader(p: {
  store: DshStore;
  modes?: Modes;
  items?: () => SidebarPluginItem[];
  footerActions?: boolean;
  disabled?: boolean;
  rail: boolean;
  activePage: () => AppPage;
  navigate: (to: SidebarDestination) => void;
  classic?: { newChat: () => void; plugins: () => void };
}) {
  const text = (key: string) => tr(p.store.settings().lang, key);
  // Hot updates can retain a drawer mounted before it supplied a shared item list.
  const items = typeof p.items === "function" ? p.items : computed(() => getSidebarPluginItems(p.store, translator(p.store)));
  const gap = () => p.rail ? 4 : 2;
  // Keep the switcher, schedules and footer reachable even with many adapters.
  const pluginHeight = () => {
    const height = sidebarItemHeight(p.rail);
    const rows = Math.max(1, Math.floor(windowSize().height / 4 / (height + gap())));
    return Math.min(items().length, rows) * (height + gap()) - gap();
  };
  return <View style={{ flexShrink: 0, alignSelf: "stretch" }}>
    <View role="navigation" style={{ paddingHorizontal: p.rail ? 0 : 10, paddingTop: p.rail ? 6 : 4,
      alignItems: p.rail ? "center" : "stretch", gap: gap() }}>
      <If when={!!p.modes}>
        <ModeMenu modes={p.modes!} zh={p.store.settings().lang === "zh-CN"} rail={p.rail} />
      </If>
      <If when={!!p.classic}>
        <SidebarItem testID="app-nav-chats" icon="plus" label={text("nav.chats")} rail={p.rail}
          selected={p.activePage() === "chats" && !p.store.activeSessionId()} press={() => p.classic!.newChat()} />
      </If>
      <If when={!p.footerActions}>
        <SidebarItem disabled={p.disabled} testID="app-nav-schedules" icon="clock" label={text("nav.schedules")} rail={p.rail}
          selected={p.activePage() === "schedules"} press={() => p.navigate("schedules")} />
        <If when={items().length > 0}>
          <Scroll testID="sidebar-plugin-items" style={{ height: pluginHeight(), alignSelf: "stretch" }}>
            <View style={{ gap: gap(), alignItems: p.rail ? "center" : "stretch" }}>
              <Each of={items()} key={item => item.id}>{item => {
                const Trailing = item().trailing;
                return <SidebarItem testID={`app-nav-plugin-${item().id}`} icon={item().icon} renderIcon={item().renderIcon}
                  trailing={Trailing ? <Trailing store={p.store} rail={p.rail} /> : undefined}
                  label={item().label} rail={p.rail} selected={p.activePage() === item().page}
                  press={() => p.navigate(item().page)} />;
              }}</Each>
            </View>
          </Scroll>
        </If>
      </If>
      <If when={!!p.classic}>
        <SidebarItem testID="app-nav-plugins" icon="puzzle" label={text("nav.plugins")} rail={p.rail}
          selected={p.activePage() === "plugins"} press={() => p.classic!.plugins()} />
      </If>
    </View>
    <If when={!p.rail || !p.classic}>
      <View testID="sidebar-header-divider" style={{ height: 1, backgroundColor: colors.sidebarBorder, marginTop: 10, marginBottom: p.rail ? 0 : 10, marginHorizontal: 18 }} />
    </If>
  </View>;
}
