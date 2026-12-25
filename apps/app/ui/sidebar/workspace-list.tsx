import { List, signal, Text, View } from "nsh";
import { ContextMenu, Menu, Submenu } from "nsh/base";
import { colors, menuPopup, Spinner, SubmenuBack, SubmenuRow, Tip } from "../../../../components/gallery-ui/index";
import type { SessionSummary } from "../../../../shared/domain-types";
import { Action, feedback, Glyph, label, pointer, rowHeight, rowStyle, Separator, Tool } from "./controls";
import type { Sidebar } from "./sidebar-state";
import { ageLabel, pending, recentKey, type Group, type TreeRow } from "./workspace-tree";

function SessionActions(props: { sidebar: Sidebar; session: SessionSummary }) {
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
      <Action testID="session-archive" label={props.session.archived ? t("取消归档", "Unarchive") : t("归档", "Archive")}
        onSelect={() => archiveSession(props.session)} />
      <Separator />
      <Action label={t("删除会话", "Delete conversation")} danger disabled={props.session.state === "running" || pending(props.session)} onSelect={() => removeSession(props.session)} />
    </>
  );
}

function SessionRow(props: { sidebar: Sidebar; row: Extract<TreeRow, { kind: "session" }> }) {
  const { t, now, selected, select } = props.sidebar;
  const session = () => props.row.session;
  const hovered = signal(false);
  const menu = signal(false);
  const active = () => selected(session().id);
  const marker = () => {
    const s = session();
    if (s.archived) return "eye-off";
    if (pending(s)) return "bell";
    if (s.state === "error") return "flag";
    return "chat";
  };
  const title = () => session().title || t("新会话", "New conversation");
  return (
    <ContextMenu margin={8} {...menuPopup()} trigger={
      <View style={{ ...rowStyle(active() || menu()), paddingLeft: props.row.nested ? 23 : 9 }}
        role="treeitem" accessibilityLevel={2} accessibilityState={{ selected: active() }} accessibilityLabel={title()}
        tooltip={<Tip label={title()} placement="right" />} onPress={() => select(session().id)}
        onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} {...feedback(active())}>
        <View class="items-center justify-center" style={{ width: 16, height: 16, flexShrink: 0 }}>
          <If when={session().unread && session().state === "idle" && !session().archived}
            else={<If when={session().state === "running" && !pending(session()) && !session().archived}
              else={<Glyph name={marker()} size={14} tint={session().state === "error" ? colors.danger : colors.muted} />}>
              <View testID="session-running" style={{ width: 14, height: 14 }}><Spinner size={14} tint={colors.muted} /></View>
            </If>}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.text }} />
          </If>
        </View>
        <Text style={{ ...label(), color: session().archived ? colors.muted : colors.text, fontWeight: session().unread ? "600" : "400" }}>{title()}</Text>
        <If when={hovered() || menu()} else={
          <Text style={{ fontSize: pointer ? 12 : 13, color: colors.muted, fontVariant: ["tabular-nums"] }}>{ageLabel(session().updatedAt, now(), t)}</Text>
        }>
          <Menu align="end" margin={8} {...menuPopup()} onOpenChange={({ open }) => menu.set(open)}
            trigger={<Tool name="ellipsis" label={t("会话操作", "Conversation actions")} />}>
            <SessionActions sidebar={props.sidebar} session={session()} />
          </Menu>
        </If>
        <If when={session().pinned && !session().archived}><Glyph name="pin" size={13} /></If>
      </View>
    }>
      <SessionActions sidebar={props.sidebar} session={session()} />
    </ContextMenu>
  );
}

function GroupActions(props: { sidebar: Sidebar; group: Group }) {
  const { t, text, newChat, move, pinGroup, removeGroup, groups } = props.sidebar;
  const movable = (by: number) => groups()[groups().findIndex((g) => g.id === props.group.id) + by]?.pinned === props.group.pinned;
  return (
    <>
      <If when={props.group.workspace}>
        <Action label={text("action.newChat")} onSelect={() => newChat(props.group.workspace)} />
      </If>
      <Action label={props.group.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")} onSelect={() => pinGroup(props.group)} />
      <Action label={t("上移", "Move up")} disabled={!movable(-1)} onSelect={() => move(props.group, -1)} />
      <Action label={t("下移", "Move down")} disabled={!movable(1)} onSelect={() => move(props.group, 1)} />
      <Separator />
      <Action label={props.group.folder ? t("移除分组", "Remove group") : t("移除项目", "Remove project")} danger onSelect={() => removeGroup(props.group)} />
    </>
  );
}

function GroupRow(props: { sidebar: Sidebar; row: Extract<TreeRow, { kind: "group" }> }) {
  const { t, text, newChat, showGroup } = props.sidebar;
  const group = () => props.row.group;
  const recent = () => group().id === recentKey;
  const hovered = signal(false);
  const menu = signal(false);
  const change = () => showGroup(group().id, !props.row.open);
  function Header() {
    return (
      <View role="treeitem" accessibilityLevel={1} accessibilityState={{ expanded: props.row.open }}
        accessibilityLabel={group().name} accessibilityDescription={group().workspace?.path}
        onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)}
        onPress={change} style={rowStyle(menu())} {...feedback()}>
        <Glyph name={hovered() ? (props.row.open ? "chevron-down" : "chevron") : recent() ? "history" : props.row.open ? "folder-open" : "folder"} />
        <Text style={{ ...label(), color: recent() ? colors.muted : colors.text }}>{group().name}</Text>
        <If when={recent() || !group().folder && (hovered() || menu())}>
          <Tool name="compose" label={text("action.newChat")} testID={recent() ? "new-chat-btn" : undefined} onPress={() => newChat(group().workspace)} />
        </If>
        <If when={!recent() && (hovered() || menu())} else={<If when={group().pinned}><Glyph name="pin" size={13} /></If>}>
          <Menu align="end" margin={8} {...menuPopup()} onOpenChange={({ open }) => menu.set(open)}
            trigger={<Tool name="ellipsis" label={t("分组操作", "Group actions")} />}>
            <GroupActions sidebar={props.sidebar} group={group()} />
          </Menu>
        </If>
      </View>
    );
  }
  return (
    <If when={recent()} else={
      <ContextMenu margin={8} {...menuPopup()} trigger={<Header />}>
        <GroupActions sidebar={props.sidebar} group={group()} />
      </ContextMenu>
    }>
      <Header />
    </If>
  );
}

export function WorkspaceList(props: { sidebar: Sidebar }) {
  const { t, rows, expanded, query } = props.sidebar;
  return (
    <List testID="workspace-tree" role="tree" each={rows()} keyExtractor={(row) => row.key}
      estimatedItemSize={rowHeight + 2} class="flex-1" contentStyle={{ paddingHorizontal: 10, paddingBottom: 16, gap: 2 }}
      empty={<Text style={{ color: colors.muted, fontSize: 13, padding: 12 }}>{query().trim() ? t("没有匹配的会话", "No matching conversations") : t("暂无会话", "No conversations yet")}</Text>}>
      {(row) => {
        const more = () => row() as Extract<TreeRow, { kind: "more" }>;
        return (
          <View>
            <If when={row().kind === "group"}><GroupRow sidebar={props.sidebar} row={row() as Extract<TreeRow, { kind: "group" }>} /></If>
            <If when={row().kind === "session"}><SessionRow sidebar={props.sidebar} row={row() as Extract<TreeRow, { kind: "session" }>} /></If>
            <If when={row().kind === "more"}>
              <View role="button" accessibilityState={{ expanded: expanded() }} onPress={() => expanded.update((v) => !v)} style={rowStyle()} {...feedback()}>
                <Glyph name={expanded() ? "chevron-up" : "chevron-down"} />
                <Text style={{ ...label(), color: colors.muted, fontSize: pointer ? 13 : 15 }}>
                  {expanded() ? t("收起会话", "Show fewer") : t(`展开其余 ${more().remaining} 个会话`, `Show ${more().remaining} more`)}
                </Text>
              </View>
            </If>
            <If when={row().kind === "empty"}>
              <Text style={{ fontSize: 13, color: colors.muted, paddingLeft: 30, paddingVertical: 6 }}>{t("暂无会话", "No conversations yet")}</Text>
            </If>
          </View>
        );
      }}
    </List>
  );
}
