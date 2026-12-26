import { platform, safeArea, Text, View } from "nsh";
import { Input, Menu } from "nsh/base";
import { colors, fieldLook, fieldText, menuPopup } from "../../../../components/gallery-ui/index";
import { getSidebarPluginItems } from "../../../../plugins/app";
import type { DshStore } from "../../../../shared/app-store";
import type { AppPage } from "../../types/navigation";
import type { MobileConnection } from "../../utils/mobile-connection";
import { Action, feedback, Glyph, label, pointer, rowStyle, Separator, Tool } from "./controls";
import { AccountFooter } from "./account-footer";
import { MobileHostBar } from "./mobile-host-bar";
import { SidebarDialog } from "./sidebar-dialog";
import { createSidebar, type Sidebar } from "./sidebar-state";
import { CloneProgressTray } from "./workspace-creator-modal";
import type { WorkspaceCreator } from "./workspace-creator-state";
import { WorkspaceList } from "./workspace-list";

export interface SessionsDrawerProps {
  store: DshStore;
  activePage: () => AppPage;
  onNavigate: (page: AppPage) => void;
  mobileConnection?: MobileConnection;
  onOpenHostSheet?: () => void;
  workspaceCreator?: WorkspaceCreator;
}

const topDestinations = [
  { id: "chats", icon: "plus" },
  { id: "schedules", icon: "clock" },
] as const;
const bottomDestinations = [
  { id: "plugins", icon: "puzzle" },
] as const;
const filters = ["all", "running", "pending", "unread"] as const;

function WorkspaceBar(props: { sidebar: Sidebar }) {
  const { t, text, searching, query, closeSearch, status, options, setOptions, createFolder, addProject } = props.sidebar;
  return (
    <View style={{ height: pointer ? 36 : 48, justifyContent: "center", paddingHorizontal: 10 }}>
      <If when={searching()} else={
        <View role="toolbar" class="flex-row items-center gap-1" style={{ paddingLeft: 9 }}>
          <Text style={{ ...label(), color: colors.muted }}>{text("nav.workspaces")}</Text>
          <Tool testID="app-search-toggle" name="search" label={t("搜索会话", "Search conversations")} onPress={() => searching.set(true)} />
          <Menu margin={8} offset={4} {...menuPopup()} trigger={
            <Tool testID="workspace-view-options" name="sliders" label={t("工作区视图选项", "Workspace view options")}
              selected={status() !== "all" || options().archived} />
          }>
            <Action label={t("按更新时间排序", "Sort by last activity")} checked={!options().manual} onSelect={() => setOptions({ manual: false })} />
            <Action label={t("按手动顺序排序", "Manual order")} checked={options().manual} onSelect={() => setOptions({ manual: true })} />
            <Action label={t("显示已归档会话", "Show archived conversations")} checked={options().archived} onSelect={() => setOptions({ archived: !options().archived })} />
            <Separator />
            <Each of={filters} key={(f) => f}>
              {(f) => <Action label={text(`filter.${f()}`)} checked={status() === f()} onSelect={() => status.set(f())} />}
            </Each>
            <Separator />
            <Action label={t("新建会话分组", "New session group")} onSelect={createFolder} />
          </Menu>
          <Tool testID="workspace-open" name="folder-plus" label={t("创建项目", "Create project")} onPress={addProject} />
        </View>
      }>
        <View {...fieldLook({ style: { height: pointer ? 32 : 44, paddingLeft: 9, borderRadius: 8 } })}>
          <Glyph name="search" size={14} />
          <Input testID="app-session-search" autoFocus value={query()} accessibilityLabel={t("搜索会话", "Search conversations")}
            placeholder={t("搜索会话名称", "Search conversations")} onChange={({ value }) => query.set(value)}
            onKeyDown={({ key }) => { if (key === "Escape") closeSearch(); }} style={fieldText({ inWell: true })} />
          <Tool testID="app-search-close" name="close" label={t("清除搜索", "Clear search")} onPress={closeSearch} />
        </View>
      </If>
    </View>
  );
}

export function SessionsDrawer(props: SessionsDrawerProps) {
  const sidebar = createSidebar(props);
  const { text, navigate, dialog } = sidebar;
  return (
    <View testID="dsh-nsh-sidebar" class="w-full flex-1" style={{ backgroundColor: colors.sidebar }}>
      <View role="navigation" style={{ paddingHorizontal: 10, paddingTop: (!platform.desktop ? safeArea().top : 0) + 4, gap: 2 }}>
        <Each of={topDestinations} key={(d) => d.id}>
          {(dest) => {
            const isNew = () => dest().id === "chats";
            const selected = () => isNew()
              ? props.activePage() === "chats" && !props.store.activeSessionId()
              : props.activePage() === dest().id;
            return (
              <View testID={`app-nav-${dest().id}`} role="button" accessibilityState={{ selected: selected() }}
                onPress={() => isNew() ? sidebar.newChat() : navigate(dest().id)} {...feedback(selected())}
                style={{ ...rowStyle(selected()), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9, borderRadius: 8 }}>
                <Glyph name={dest().icon} size={18} tint={selected() ? colors.text : colors.muted} />
                <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>{text(`nav.${dest().id}`)}</Text>
              </View>
            );
          }}
        </Each>
        <Each of={getSidebarPluginItems(props.store, sidebar.t)} key={(item) => item.id}>
          {(item) => {
            const selected = () => props.activePage() === item().page;
            return (
              <View testID={`app-nav-plugin-${item().id}`} role="button" accessibilityState={{ selected: selected() }}
                onPress={() => navigate(item().page)} {...feedback(selected())}
                style={{ ...rowStyle(selected()), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9, borderRadius: 8 }}>
                <Glyph name={item().icon} size={18} tint={selected() ? colors.text : colors.muted} />
                <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>{item().label}</Text>
              </View>
            );
          }}
        </Each>
        <Each of={bottomDestinations} key={(d) => d.id}>
          {(dest) => {
            const selected = () => props.activePage() === dest().id;
            return (
              <View testID={`app-nav-${dest().id}`} role="button" accessibilityState={{ selected: selected() }}
                onPress={() => navigate(dest().id)} {...feedback(selected())}
                style={{ ...rowStyle(selected()), height: pointer ? 36 : 44, gap: 10, paddingHorizontal: 9, borderRadius: 8 }}>
                <Glyph name={dest().icon} size={18} tint={selected() ? colors.text : colors.muted} />
                <Text style={{ ...label(), fontWeight: selected() ? "600" : "500" }}>{text(`nav.${dest().id}`)}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <View style={{ height: 1, backgroundColor: colors.sidebarBorder, marginVertical: 10, marginHorizontal: 18 }} />
      <WorkspaceBar sidebar={sidebar} />
      <WorkspaceList sidebar={sidebar} />
      <If when={!platform.desktop && !!props.mobileConnection && !!props.onOpenHostSheet}>
        <MobileHostBar sidebar={sidebar} connection={props.mobileConnection!} onOpenSheet={props.onOpenHostSheet!} />
      </If>
      <If when={!!props.workspaceCreator}>
        <CloneProgressTray creator={props.workspaceCreator!} />
      </If>
      <AccountFooter sidebar={sidebar} activePage={props.activePage} />
      <If when={dialog()}>
        <SidebarDialog store={props.store} prompt={dialog()!} t={sidebar.t} close={() => dialog.set(null)} />
      </If>
    </View>
  );
}
