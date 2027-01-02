import { Slot } from "../../../inject/slots";
import { viewport as windowSize } from "../../../components/native/zoom";
import { computed, linkedSignal, Scroll, View } from "nsh";
import { ContextMenu, Popover } from "nsh/base";
import { getSidebarPluginItems } from "../../../inject/app";
import type { SidebarPluginItem } from "../../../inject/app-types";
import { colors, menuPopup, popupSurface } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import { tr } from "../../../shared/i18n-catalog";
import { translator } from "../../pages/layout";
import { ModeMenu, type Modes } from "../../shell/modes";
import type { AppPage } from "../../types/navigation";
import { SidebarItem, sidebarItemHeight } from "./sidebar-item";
import { Action, pointer, Tool } from "./controls";
import { sidebarPins } from "./sidebar-pins";

export type SidebarDestination = "schedules" | SidebarPluginItem["page"];
type Shortcut = Omit<SidebarPluginItem, "page"> & { page: SidebarDestination };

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
  const t = translator(p.store);
  const pins = sidebarPins(p.store);
  const shortcuts = computed(() => {
    const rows: Shortcut[] = [];
    if (!p.footerActions) {
      rows.push({ id: "schedules", page: "schedules", label: text("nav.schedules"), icon: "clock" });
      for (const item of items()) rows.push({ ...item, id: "plugin-" + item.id });
    }
    return rows;
  });
  const hidden = () => (p.classic ? pins().hidden() : []);
  const pinned = computed(() => shortcuts().filter((item) => !hidden().includes(item.page)));
  const more = computed(() => shortcuts().filter((item) => hidden().includes(item.page)));
  const gap = () => (p.rail ? 4 : 2);
  const dividerSpacing = () => (pointer && p.classic ? 6 : 10);
  function ShortcutRow(row: { item: Shortcut; close?: () => void }) {
    const id = () => "app-nav-" + row.item.id;
    const rail = () => p.rail && !row.close;
    const pinLabel = () => row.close ? t("固定到侧栏", "Pin to sidebar") : t("从左侧栏取消固定", "Unpin from sidebar");
    const toggle = () => pins().setPinned(row.item.page, !!row.close);
    const activate = () => {
      const page = row.item.page;
      row.close?.();
      p.navigate(page);
    };
    const Trailing = row.item.trailing;
    const Item = () => (
      <SidebarItem testID={id()} label={row.item.label} icon={row.item.icon} renderIcon={row.item.renderIcon}
        selected={p.activePage() === row.item.page} disabled={p.disabled} press={activate} rail={rail()}
        pin={p.classic ? { pinned: !row.close, label: pinLabel(), toggle } : undefined}
        trailing={Trailing ? <Trailing store={p.store} rail={rail()} /> : undefined} />
    );
    return <If when={!!p.classic && rail()} else={<Item />}>
      <ContextMenu trigger={<Item />} margin={8} {...menuPopup()}>
        <Action testID={id() + "-unpin"} label={pinLabel()} onSelect={toggle} />
      </ContextMenu>
    </If>;
  }
  function More(props: { hovered?: () => boolean }) {
    const open = linkedSignal(() => {
      p.store.deviceScope();
      return false;
    });
    const rowHeight = sidebarItemHeight(false) + 2;
    const height = () => Math.min(more().length * rowHeight - 2, Math.floor(windowSize().height * 0.4));
    return (
      <If when={!pointer || !props.hovered || props.hovered() || open()}>
        <Popover open={open()} onOpenChange={event => open.set(event.open)} placement={p.rail ? "right" : "bottom"}
          align={p.rail ? "start" : "end"} margin={8} offset={4} popupStyle={{ ...popupSurface(), width: Math.min(272, windowSize().width - 16) }}
          trigger={<Tool testID="app-nav-more" name="ellipsis" label={t("更多", "More")}
            selected={open() || more().some(item => item.page === p.activePage())} />}>
          <Scroll testID="app-nav-more-popup" style={{ height: height() }} contentStyle={{ gap: 2 }}>
            <Each of={more()} key={item => item.page}>{item => <ShortcutRow item={item()} close={() => open.set(false)} />}</Each>
          </Scroll>
        </Popover>
      </If>
    );
  }
  return (
    <View style={{ flexShrink: 0, alignSelf: "stretch" }}>
      <View
        role="navigation"
        style={{
          paddingHorizontal: p.rail ? 0 : 10,
          paddingTop: p.rail ? 6 : 4,
          alignItems: p.rail ? "center" : "stretch",
          gap: gap(),
        }}
      >
        <Slot name="sidebar.brand.mark" store={p.store} owner={{ rail: p.rail }} />
        <If when={!p.rail}>
          <Slot name="sidebar.brand.name" store={p.store} />
        </If>
        <If when={!!p.modes}>
          <ModeMenu modes={p.modes!} zh={p.store.settings().lang === "zh-CN"} rail={p.rail} />
        </If>
        <If when={!!p.classic}>
          <Slot
            name="sidebar.chat.conversation"
            store={p.store}
            owner={{ newChat: p.classic!.newChat, rail: p.rail }}
          >
            <SidebarItem
              testID="app-nav-chats"
              icon="plus"
              label={text("nav.chats")}
              rail={p.rail}
              selected={p.activePage() === "chats" && !p.store.activeSessionId()}
              press={() => p.classic!.newChat()}
            />
          </Slot>
        </If>
        <Each of={pinned()} key={(item) => item.page}>
          {(item) => <ShortcutRow item={item()} />}
        </Each>
        <If when={!!p.classic}>
          <SidebarItem
            testID="app-nav-plugins"
            icon="puzzle"
            label={text("nav.plugins")}
            rail={p.rail}
            selected={p.activePage() === "plugins"}
            press={() => p.classic!.plugins()}
            renderAction={(hovered) => (
              <If when={!p.rail && more().length > 0}>
                <More hovered={hovered} />
              </If>
            )}
          />
          <If when={p.rail && more().length > 0}>
            <More />
          </If>
        </If>
      </View>
      <If when={!p.rail || !p.classic}>
        <View
          testID="sidebar-header-divider"
          style={{
            height: 1,
            backgroundColor: colors.sidebarBorder,
            marginTop: dividerSpacing(),
            marginBottom: p.rail ? 0 : dividerSpacing(),
            marginHorizontal: 18,
          }}
        />
      </If>
    </View>
  );
}
