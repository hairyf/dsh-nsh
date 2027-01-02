import { computed, Scroll, Text, View, type JSX } from "nsh";
import { getSidebarPluginItems } from "../../../inject/app";
import { Input, Menu } from "nsh/base";
import { colors, fieldLook, fieldText, menuPopup } from "../../../components/gallery-ui/index";
import { tr } from "../../../shared/i18n-catalog";
import { translator } from "../../pages/layout";
import { SidebarHeader } from "./sidebar-header";
import type { DshStore } from "../../../shared/app-store";
import type { AppPage } from "../../types/navigation";
import type { MobileConnection } from "../../utils/mobile-connection";
import { Action, Glyph, label, pointer, Separator, Tool } from "./controls";
import type { Modes } from "../../shell/modes";
import { AccountFooter } from "./account-footer";
import { Slot } from "../../../inject/slots";
import { SidebarDialog } from "./sidebar-dialog";
import { createSidebar, type Sidebar } from "./sidebar-state";
import { EditProject } from "./edit-project";
import { CloneProgressTray } from "./workspace-creator-modal";
import type { WorkspaceProviderController } from "../../../inject/app-types";
import type { WorkspaceCreator } from "./workspace-creator-state";
import { WorkspaceList } from "./workspace-list";

export interface SessionsDrawerProps {
  store: DshStore;
  activePage: () => AppPage;
  computerName: () => string;
  onNavigate: (page: AppPage) => void;
  onArchived?: (sessionId: string) => void;
  mobileConnection?: MobileConnection;
  onOpenHostSheet?: () => void;
  workspaceCreator?: WorkspaceCreator;
  modes?: Modes;
  ssh?: WorkspaceProviderController;
}

const filters = ["all", "running", "pending", "unread"] as const;

function WorkspaceBar(props: { sidebar: Sidebar }) {
  const { t, text, searching, query, closeSearch, status, options, setOptions, createFolder, addProject } = props.sidebar;
  return (
    <View style={{ height: pointer ? 32 : 48, justifyContent: "center", paddingHorizontal: 10 }}>
      <If
        when={searching()}
        else={
          <View
            role="toolbar"
            class="flex-row items-center gap-1"
            style={{ paddingLeft: pointer ? 9 : 6 }}
          >
            <Text
              style={{
                ...label(),
                ...(pointer ? { fontSize: 12, fontWeight: "600" } : {}),
                color: colors.muted,
              }}
            >
              {text("nav.workspaces")}
            </Text>
            <Tool
              testID="app-search-toggle"
              name="search"
              label={t("搜索会话", "Search conversations")}
              onPress={() => searching.set(true)}
            />
            <Menu
              margin={8}
              offset={4}
              {...menuPopup()}
              trigger={
                <Tool
                  testID="workspace-view-options"
                  name="sliders"
                  label={t("工作区视图选项", "Workspace view options")}
                  selected={status() !== "all" || options().archived}
                />
              }
            >
              <Action
                label={t("按更新时间排序", "Sort by last activity")}
                checked={!options().manual}
                onSelect={() => setOptions({ manual: false })}
              />
              <Action
                label={t("按手动顺序排序", "Manual order")}
                checked={options().manual}
                onSelect={() => setOptions({ manual: true })}
              />
              <Action
                label={t("显示已归档会话", "Show archived conversations")}
                checked={options().archived}
                onSelect={() => setOptions({ archived: !options().archived })}
              />
              <Separator />
              <Each of={filters} key={(f) => f}>
                {(f) => (
                  <Action
                    label={text(`filter.${f()}`)}
                    checked={status() === f()}
                    onSelect={() => status.set(f())}
                  />
                )}
              </Each>
              <Separator />
              <Action label={t("新建会话分组", "New session group")} onSelect={createFolder} />
            </Menu>
            <Slot name="sidebar.workspaces.header.action" store={props.sidebar.store} />
            <Tool
              testID="workspace-open"
              name="folder-plus"
              label={t("创建项目", "Create project")}
              onPress={addProject}
            />
          </View>
        }
      >
        <View
          {...fieldLook({ style: { height: pointer ? 32 : 44, paddingLeft: 9, borderRadius: 8 } })}
        >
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

function WorkspaceBody(props: { sidebar: Sidebar; creator?: WorkspaceCreator }) {
  const { sidebar } = props;
  return (
    <>
      <Slot name="sidebar.workspaces" store={sidebar.store}>
        <WorkspaceBar sidebar={sidebar} />
        <WorkspaceList sidebar={sidebar} />
      </Slot>
      <If when={!!props.creator}>
        <Slot
          name="sidebar.workspaces.directoryFlow"
          store={sidebar.store}
          owner={{ creator: props.creator }}
        />
        <CloneProgressTray creator={props.creator!} />
      </If>
      <If when={sidebar.editingProject()}>
        <EditProject sidebar={sidebar} />
      </If>
      <If when={sidebar.dialog()}>
        <SidebarDialog
          store={sidebar.store}
          prompt={sidebar.dialog()!}
          t={sidebar.t}
          close={() => sidebar.dialog.set(null)}
        />
      </If>
    </>
  );
}

// The header, account and their hit targets belong to the host. Only the
// expanded classic list needs workspace subscriptions, filters and dialogs.
export function SessionsDrawer(props: SessionsDrawerProps & {
  rail: boolean;
  SidebarBody?: () => JSX.Element;
  modeInTitle?: boolean;
  startupFooter?: boolean;
  newChat: () => void;
}) {
  const { store, SidebarBody, onNavigate: navigate } = props;
  const sidebar = { store, navigate, t: translator(store), text: (key: string) => tr(store.settings().lang, key) };
  const locked = props.startupFooter !== undefined;
  const items = computed(() => locked ? [] : getSidebarPluginItems(store, sidebar.t));
  const footerActions = () => !!SidebarBody && (props.startupFooter ?? props.modes?.active()?.modeSidebarActions === "footer");
  function Column(p: { workspace?: Sidebar }) {
    const classic = SidebarBody ? undefined : {
      newChat: () => p.workspace ? p.workspace.newChat() : props.newChat(),
      plugins: () => navigate("plugins"),
    };
    const Header = () => <If when={!props.modeInTitle || !footerActions()}>
      <SidebarHeader store={store} modes={props.modeInTitle ? undefined : props.modes} disabled={locked} rail={props.rail} activePage={props.activePage}
        navigate={navigate} classic={classic} items={items} footerActions={footerActions()} />
    </If>;
    return (
      <View
        testID="dsh-nsh-sidebar"
        class="w-full flex-1"
        style={{ backgroundColor: colors.sidebar, overflow: "hidden" }}
      >
        {classic ? (
          <Scroll
            testID="classic-navigation"
            style={{ flexGrow: props.rail ? 1 : 0, flexShrink: 1, minHeight: 0 }}
          >
            <Header />
          </Scroll>
        ) : (
          <Header />
        )}
        <Slot name="sidebar.panellist" store={store} owner={{ rail: props.rail }} />
        <Slot name="sidebar.panellist.actions" store={store} owner={{ rail: props.rail }} />
        {SidebarBody ? (
          <SidebarBody />
        ) : p.workspace ? (
          <WorkspaceBody sidebar={p.workspace} creator={props.workspaceCreator} />
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <Slot name="sidebar.panellist.trailing" store={store} owner={{ rail: props.rail }} />
        <Slot name="sidebar.footer.action" store={store} owner={{ rail: props.rail }} />
        <AccountFooter
          disabled={locked}
          sidebar={sidebar}
          computerName={props.computerName}
          activePage={props.activePage}
          items={footerActions() ? items : undefined}
          rail={props.rail}
          mobileConnection={props.mobileConnection}
          onOpenHostSheet={props.onOpenHostSheet}
        />
      </View>
    );
  }
  function WorkspaceColumn() {
    const workspace = createSidebar(props);
    return <Column workspace={workspace} />;
  }
  return (
    <Slot name="sidebar" store={store} owner={{ rail: props.rail, navigate }}>
      <If when={!SidebarBody && !props.rail} else={<Column />}>
        <WorkspaceColumn />
      </If>
    </Slot>
  );
}
