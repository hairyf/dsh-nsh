import { getActiveAppPlugins } from "../../../inject/app";
import type { SessionHoverItem } from "../../../inject/app-types";
import { computed, List, type ListRef, signal, Text, View, windowSize } from "nsh";
import { RunningDots } from "../../ui/running-dots";
import { Button as BaseButton, ContextMenu, Menu, MenuItem, Submenu, Tooltip } from "nsh/base";
import {
  alpha,
  colors,
  createPresence,
  Icon,
  iconButtonLook,
  menuIndicator,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuItemSize,
  MenuMark,
  menuPopup,
  SubmenuBack,
  SubmenuRow,
  tooltipLook,
  tooltipNote,
  tooltipText,
} from "../../../components/gallery-ui/index";
import type { SessionSummary } from "../../../shared/domain-types";
import { Action, feedback, Glyph, label, pointer, rowHeight, rowStyle, Separator, Tool } from "./controls";
import type { Sidebar } from "./sidebar-state";
import { ageLabel, pending, recentKey, runningSession, type Group, type TreeRow } from "./workspace-tree";

function SessionActions(props: { sidebar: Sidebar; session: SessionSummary; inlineArchive?: boolean }) {
  const { t, store, update, rename, removeSession, archiveSession } = props.sidebar;
  const setFolder = (folderId: string | null) => update("folders/assign", { sessionId: props.session.id, folderId });
  const move = () => t("移至分组", "Move to group");
  return (
    <>
      <Action label={props.session.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")}
        disabled={props.session.archived && !props.session.pinned}
        onSelect={() => update("sessions/pin", { sessionId: props.session.id, value: !props.session.pinned })} />
      <Action label={t("重命名", "Rename")} onSelect={() => rename(props.session)} />
      <If when={store.folders().length > 0}>
        <Submenu offset={4} trigger={<SubmenuRow label={move()} />} back={<SubmenuBack label={move()} />}>
          <Each of={store.folders()} key={(f) => f.id}>
            {(f) => <Action label={f().name} checked={props.session.folderId === f().id || f().sessionIds.includes(props.session.id)} onSelect={() => setFolder(f().id)} />}
          </Each>
          <Separator />
          <Action label={t("移出分组", "Remove from group")} onSelect={() => setFolder(null)} />
        </Submenu>
      </If>
      <If when={!props.inlineArchive}><Action testID="session-archive" disabled={props.sidebar.archiving() !== null} label={props.session.archived ? t("取消归档", "Unarchive") : t("归档", "Archive")}
        onSelect={() => archiveSession(props.session)} /></If>
      <Separator />
      <Action label={t("删除会话", "Delete conversation")} danger disabled={props.session.state === "running" || pending(props.session)} onSelect={() => removeSession(props.session)} />
    </>
  );
}

function SessionTip(props: { title: string; sections: (SessionHoverItem & { id: string })[] }) {
  const rich = () => props.sections.length > 0;
  const side = () => rich() && windowSize().width < 700 ? "bottom" : "right";
  const presence = createPresence(side());
  return (
    <Tooltip placement={side()} align={rich() ? "start" : "center"} onOpen={presence.show} onClose={presence.hide}>
      <View class={tooltipLook({ rich: rich() }).class} style={{ ...presence.style, maxWidth: rich() ? Math.min(320, windowSize().width - 24) : undefined }}>
        <Text class={tooltipText}>{props.title}</Text>
        <Each of={props.sections} key={item => item.id}>
          {item => (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
              <Icon name={item().icon} {...menuItemGlyph()} />
              <View style={{ minWidth: 0, flexShrink: 1 }}>
                <Text class={tooltipText} style={{ numberOfLines: 1 }}>{item().label}</Text>
                <Text class={tooltipNote}>{item().note}</Text>
              </View>
            </View>
          )}
        </Each>
      </View>
    </Tooltip>
  );
}

const groupInset = 6;
const groupIconSize = 16;

function SessionRow(props: { sidebar: Sidebar; row: Extract<TreeRow, { kind: "session" }> }) {
  const { store, t, now, selected, select } = props.sidebar;
  const session = () => props.row.session;
  const hovered = signal(false);
  const menu = signal(false);
  const active = () => selected(session().id);
  const ready = store.engineReady;
  const sections = computed(() => {
    if (!ready() || !session().id) return [];
    return getActiveAppPlugins(store, "app.session.hover").flatMap((plugin) => {
      const item = plugin.sessionHover?.(store, session());
      return item ? [{ id: plugin.meta.id, ...item }] : [];
    });
  });
  const running = () => runningSession(session());
  const unread = () => !active() && !session().archived && session().state === "idle" && session().unread;
  const marker = (): "eye-off" | "bell" | "flag" | null => {
    const s = session();
    if (s.archived) return "eye-off";
    if (pending(s)) return "bell";
    if (s.state === "error") return "flag";
    return null;
  };
  // DSH sidebar.session.row.leading shares the status column in every group.
  const leading = computed(() => {
    if (!ready() || marker() || running() || unread() || session().projectionValues?.blank)
      return [];
    if (!session().id) return [];
    return getActiveAppPlugins(store, "app.session.leading").filter((p) => p.sessionBadge);
  });
  const title = () => session().title || t("新会话", "New conversation");
  return (
    <ContextMenu disabled={!ready()} margin={8} {...menuPopup()} trigger={
      <BaseButton testID={`sidebar-session-${session().id}`} disabled={!ready()}
          style={{
            ...rowStyle(active() || menu()),
            paddingLeft: groupInset,
            opacity: ready() ? 1 : 0.5,
          }}
        role="treeitem" accessibilityLevel={2} accessibilityState={{ selected: active(), disabled: !ready() }} accessibilityLabel={title() + (running() ? t("，运行中", ", running") : unread() ? t("，已完成未读", ", completed, unread") : "")}
        tooltip={<SessionTip sections={sections()} title={title()} />} onPress={() => select(session().id)}
        onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} {...feedback(active())}>
          <View class="items-center justify-center" style={{ width: groupIconSize, flexShrink: 0 }}>
            <If when={marker()}>
              {(name) => (
                <Glyph
                  name={name()}
                  size={14}
                  tint={session().state === "error" ? colors.danger : colors.muted}
                />
              )}
            </If>
            <Each of={leading()} key={(p) => p.meta.id}>
              {(p) => p().sessionBadge!({ store, sessionId: session().id, session, header: false })}
            </Each>
          </View>
        <Text style={{ ...label(), color: session().archived ? colors.muted : colors.text }}>{title()}</Text>
        <If when={session().pinned && !session().archived}><Glyph name="pin" size={13} /></If>
        <If when={props.sidebar.archiving() !== session().id} else={
          <Text testID="session-archive-progress" style={{ color: colors.muted, fontSize: 12 }}>
            {session().archived ? t("恢复中…", "Restoring…") : t("归档中…", "Archiving…")}
          </Text>
        }>
        <If when={ready() && (hovered() || menu())} else={
          <If when={(ready() && running()) || unread()} else={
            <Text style={{fontSize:pointer?12:13,color:colors.muted,fontVariant:["tabular-nums"]}}>{ageLabel(session().updatedAt, now(), t)}</Text>
          }>
            <View style={{width:22,height:22,alignItems:"center",justifyContent:"center"}}>
              <If when={running()} else={
                <View testID="session-unread" style={{width:14,height:14,borderRadius:7,backgroundColor:alpha("#3478f6",0.13),alignItems:"center",justifyContent:"center"}}>
                  <View style={{width:6,height:6,borderRadius:3,backgroundColor:"#3478f6"}} />
                </View>
              }><RunningDots /></If>
            </View>
          </If>
        }>
          <View style={{flexDirection:"row",alignItems:"center",gap:2}}>
            <If when={props.sidebar.archiving() === null}><Tool compact name={session().archived ? "unarchive" : "archive"} testID="session-archive-inline"
              label={session().archived ? t("取消归档", "Unarchive") : t("归档", "Archive")}
              onPress={() => props.sidebar.archiveSession(session())} /></If>
            <Menu align="end" margin={8} {...menuPopup()} onOpenChange={({ open }) => menu.set(open)}
              trigger={<Tool compact name="more-vertical" label={t("会话操作", "Conversation actions")} />}>
              <SessionActions sidebar={props.sidebar} session={session()} inlineArchive />
            </Menu>
          </View>
        </If>
        </If>
      </BaseButton>
    }>
      <SessionActions sidebar={props.sidebar} session={session()} />
    </ContextMenu>
  );
}

function GroupActions(props: { sidebar: Sidebar; group: Group }) {
  const { t, text, newChat, move, pinGroup, removeGroup, groups, options, setOptions } =
    props.sidebar;
  if (props.group.id === recentKey) {
    const entries = [
      { key: "hideOtherWorkspaces", label: () => t("隐藏其他工作区", "Hide other workspaces") },
      { key: "hideDefaultWorkspace", label: () => t("隐藏默认工作区", "Hide default workspace") },
    ] as const;
    return (
      <Each of={entries} key={(entry) => entry.key}>
        {(entry) => (
          <MenuItem
            accessibilityLabel={entry().label()}
            checked={!!options()[entry().key]}
            onSelect={() => setOptions({ [entry().key]: !options()[entry().key] })}
            indicatorClass={menuIndicator}
            indicator={<MenuMark size={menuItemSize.icon} tint={colors.text} />}
            {...menuItemLook({ style: { flexDirection: "row-reverse", minHeight: 34 } })}
          >
            <Text style={menuItemLabel()}>{entry().label()}</Text>
          </MenuItem>
        )}
      </Each>
    );
  }
  const movable = (by: number) => groups()[groups().findIndex((g) => g.id === props.group.id) + by]?.pinned === props.group.pinned;
  return (
    <>
      <If when={props.group.workspace}>
        <Action label={text("action.newChat")} onSelect={() => newChat(props.group.workspace)} />
        <Action
          label={t("编辑工作区…", "Edit workspace…")}
          onSelect={() => props.sidebar.editingProject.set(props.group.workspace!)}
        />
      </If>
      <Action label={props.group.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")} onSelect={() => pinGroup(props.group)} />
      <Action label={t("上移", "Move up")} disabled={!movable(-1)} onSelect={() => move(props.group, -1)} />
      <Action label={t("下移", "Move down")} disabled={!movable(1)} onSelect={() => move(props.group, 1)} />
      <Separator />
      <Action label={props.group.folder ? t("移除分组", "Remove group") : t("移除项目", "Remove project")} danger onSelect={() => removeGroup(props.group)} />
    </>
  );
}

// Align the passive pin with the compact Tool replaced on hover and the sticky header action.
const groupActionWidth = pointer ? 22 : iconButtonLook().style.width;

function GroupRow(props: { sidebar: Sidebar; row: Extract<TreeRow, { kind: "group" }> }) {
  const { t, text, newChat, showGroup } = props.sidebar;
  const group = () => props.row.group;
  const recent = () => group().id === recentKey;
  const popup = menuPopup({ minWidth: recent() ? 144 : undefined });
  const hovered = signal(false);
  const menu = signal(false);
  const showActions = () => hovered() || menu();
  const change = () => showGroup(group().id, !props.row.open);
  function Header() {
    return (
      <BaseButton role="treeitem" accessibilityLevel={1} accessibilityState={{ expanded: props.row.open }}
        accessibilityLabel={group().name} accessibilityDescription={group().workspace?.path}
        onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)}
        onPress={change}
        style={{ ...rowStyle(menu()), paddingLeft: groupInset }}
        {...feedback()}
      >
        <Glyph
          size={groupIconSize}
          name={
            hovered()
              ? props.row.open
                ? "chevron-down"
                : "chevron"
              : recent()
                ? "history"
                : props.row.open
                  ? "folder-open"
                  : "folder"
          }
        />
        <Text style={{ ...label(), color: recent() ? colors.muted : colors.text }}>{group().name}</Text>
        <If
          when={showActions()}
          else={
            <If when={group().pinned}>
              <View
                testID={`workspace-pin-${group().id}`}
                style={{
                  width: groupActionWidth,
                  flexShrink: 0,
                  alignItems: "center",
                  pointerEvents: "none",
                }}
              >
                <Glyph name="pin" size={13} />
              </View>
            </If>
          }
        >
          <Menu
            align="end"
            margin={8}
            {...popup}
            onOpenChange={({ open }) => menu.set(open)}
            trigger={
              <Tool
                compact
                name="ellipsis"
                testID={recent() ? "recent-actions" : undefined}
                label={
                  recent()
                    ? t("最近活动操作", "Recent activity actions")
                    : t("分组操作", "Group actions")
                }
              />
            }
          >
            <GroupActions sidebar={props.sidebar} group={group()} />
          </Menu>
        </If>
        <If when={recent() || (!group().folder && showActions())}>
          <Tool
            compact
            name="compose"
            label={text("action.newChat")}
            testID={recent() ? "new-chat-btn" : `workspace-new-chat-${group().id}`}
            onPress={() => newChat(group().workspace)}
          />
        </If>
      </BaseButton>
    );
  }
  return (
    <ContextMenu margin={8} {...popup} trigger={<Header />}>
      <GroupActions sidebar={props.sidebar} group={group()} />
    </ContextMenu>
  );
}

export function WorkspaceList(props: { sidebar: Sidebar }) {
  const { t, rows, expanded, query } = props.sidebar;
  const scrollY = signal(0);
  let listRef: ListRef | undefined;
  const recentRow = computed(() => {
    const first = rows()[0];
    return first && first.kind === "group" && first.group.id === recentKey ? first : null;
  });
  const recentBodyCount = computed(() => {
    const list = rows();
    if (!recentRow()?.open) return 0;
    let count = 0;
    for (let i = 1; i < list.length; i++) {
      if (list[i].kind === "group") break;
      count++;
    }
    return count;
  });
  // Keep one header mounted from rest until the next group pushes it out.
  const stride = rowHeight + 2;
  const recentTop = computed(() => Math.min(0, recentBodyCount() * stride - scrollY()));
  return (
    // Keep a group and its first session reachable in short drawers. While searching,
    // let the list shrink with the keyboard instead of pushing the footer offscreen.
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 2 * stride, minHeight: props.sidebar.searching() ? 0 : 2 * stride,
      position: "relative", overflow: "hidden" }}>
      <List ref={(r) => { listRef = r; }} testID="workspace-tree" role="tree" each={rows()} keyExtractor={(row) => row.key}
        estimatedItemSize={stride} class="flex-1" contentStyle={{ paddingHorizontal: 10, paddingBottom: 16, gap: 2 }}
        onScroll={(e) => scrollY.set(e.offset.y)}
        empty={<Text style={{ color: colors.muted, fontSize: 13, padding: 12 }}>{query().trim() ? t("没有匹配的会话", "No matching conversations") : t("暂无会话", "No conversations yet")}</Text>}>
        {(row) => {
          const more = () => row() as Extract<TreeRow, { kind: "more" }>;
          return (
            <View>
              <If when={row().kind === "group"}>
                <If when={row().key === recentKey && !!recentRow()} else={<GroupRow sidebar={props.sidebar} row={row() as Extract<TreeRow, { kind: "group" }>} />}>
                  <View style={{ height: rowHeight }} />
                </If>
              </If>
              <If when={row().kind === "session"}><SessionRow sidebar={props.sidebar} row={row() as Extract<TreeRow, { kind: "session" }>} /></If>
              <If when={row().kind === "more"}>
                <BaseButton expanded={expanded()} onPress={() => expanded.update((v) => !v)} style={rowStyle()} {...feedback()}>
                  <Glyph name={expanded() ? "chevron-up" : "chevron-down"} />
                  <Text style={{ ...label(), color: colors.muted, fontSize: pointer ? 13 : 15 }}>
                    {expanded() ? t("收起会话", "Show fewer") : t(`展开其余 ${more().remaining} 个会话`, `Show ${more().remaining} more`)}
                  </Text>
                </BaseButton>
              </If>
              <If when={row().kind === "empty"}>
                <Text style={{ fontSize: 13, color: colors.muted, paddingLeft: 30, paddingVertical: 6 }}>{t("暂无会话", "No conversations yet")}</Text>
              </If>
            </View>
          );
        }}
      </List>
      <If when={!!recentRow() && recentTop() > -stride}>
        <View
          testID="recent-sticky-header"
          style={{
            position: "absolute",
            top: recentTop(),
            left: 0,
            right: 0,
            zIndex: 2,
            paddingHorizontal: 10,
            height: stride,
            backgroundColor: colors.sidebar,
            borderBottomWidth: 1,
            borderBottomColor: scrollY() > 0 ? colors.sidebarBorder : colors.sidebar,
          }}
        >
          <GroupRow
            sidebar={{
              ...props.sidebar,
              showGroup: (id, value) => {
                if (id === recentKey && scrollY() !== 0) {
                  scrollY.set(0);
                  listRef?.scrollToOffset?.({ offset: 0, animated: false });
                }
                props.sidebar.showGroup(id, value);
              },
            }}
            row={recentRow()!}
          />
        </View>
      </If>
    </View>
  );
}
