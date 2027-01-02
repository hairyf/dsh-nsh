import { getActiveAppPlugins } from "../../../inject/app";
import { Slot } from "../../../inject/slots";
import type { SessionHoverItem } from "../../../inject/app-types";
import { batch, cleanup, computed, List, type ListRef, reduceMotion, signal, Text, View, windowSize } from "nsh";
import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { RunningDots } from "../../ui/running-dots";
import { Button as BaseButton, Collapsible, ContextMenu, Menu, MenuItem, Submenu, Tooltip } from "nsh/base";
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
  Tip,
  tooltipLook,
  tooltipNote,
  tooltipText,
} from "../../../components/gallery-ui/index";
import type { SessionSummary } from "../../../shared/domain-types";
import { activeRemote, isSshPath } from "../ssh-workspace/active";
import { signalBars } from "../ssh-workspace/latency";
import { Action, feedback, Glyph, label, pointer, rowHeight, rowStyle, Separator, Tool } from "./controls";
import type { Sidebar } from "./sidebar-state";
import { ageLabel, pending, recentKey, recentLimit, runningSession, type Group, type TreeRow } from "./workspace-tree";

function SessionActions(props: { sidebar: Sidebar; session: SessionSummary; inlineArchive?: boolean }) {
  const { t, store, update, rename, removeSession, archiveSession } = props.sidebar;
  const setFolder = (folderId: string | null) => update("folders/assign", { sessionId: props.session.id, folderId });
  const move = () => t("移至分组", "Move to group");
  return (
    <>
      <Slot
        name="sidebar.workspaces.session.menu.item"
        store={store}
        owner={{ session: props.session, sessionId: props.session.id }}
      />
      <Action
        label={props.session.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")}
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
  const waiting = () => !session().archived && pending(session());
  const failed = () => !session().archived && session().state === "error";
  const prompt = () => session().state === "waiting-approval" ? t("待审批", "Approval") : t("待回答", "Answer");
  const statusLabel = () => {
    if (waiting()) return prompt();
    if (running()) return t("运行中", "running");
    if (failed()) return t("执行失败", "failed");
    if (unread()) return t("已完成未读", "completed, unread");
    return "";
  };
  // DSH sidebar.session.row.leading shares the status column in every group.
  const leading = computed(() => {
    if (!ready() || session().archived || statusLabel() || session().projectionValues?.blank)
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
        role="treeitem" accessibilityLevel={2} accessibilityState={{ selected: active(), disabled: !ready() }} accessibilityLabel={title() + (statusLabel() ? t("，", ", ") + statusLabel() : "")}
        tooltip={<SessionTip sections={sections()} title={title()} />} onPress={() => select(session().id)}
        onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} {...feedback(active())}>
          <View class="items-center justify-center" style={{ width: groupIconSize, flexShrink: 0 }}>
            <If when={session().archived}><Icon name="eye-off" size={14} tint={colors.muted} /></If>
            <If when={waiting()}>
              <View testID={"session-" + session().state}>
                <If when={session().state === "waiting-approval"} else={<LucideIcon name="circle-question-mark" size={15} tint={colors.text} />}>
                  <LucideIcon name="triangle-alert" size={15} tint={colors.warn} />
                </If>
                <View style={{ position: "absolute", top: -1, right: -1, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.info }} />
              </View>
            </If>
            <If when={failed()}><View testID="session-error"><LucideIcon name="circle-x" size={16} tint={colors.danger} /></View></If>
            <If when={ready() && running()}><RunningDots /></If>
            <If when={unread()}>
              <View testID="session-unread" style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: alpha(colors.info, 0.13), alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.info }} />
              </View>
            </If>
            <Slot
              name="sidebar.session.row.leading"
              store={store}
              owner={{ session: session(), sessionId: session().id }}
            />
            <Each of={leading()} key={(p) => p.meta.id}>
              {(p) => p().sessionBadge!({ store, sessionId: session().id, session, header: false })}
            </Each>
          </View>
          <Text style={{ ...label(), color: session().archived ? colors.muted : colors.text }}>
            {title()}
          </Text>
          <Slot
            name="sidebar.session.row.trailing"
            store={store}
            owner={{ session: session(), sessionId: session().id }}
          />
          <If when={session().pinned && !session().archived}>
            <Glyph name="pin" size={13} />
          </If>
          <If
            when={props.sidebar.archiving() !== session().id}
            else={
              <Text testID="session-archive-progress" style={{ color: colors.muted, fontSize: 12 }}>
                {session().archived ? t("恢复中…", "Restoring…") : t("归档中…", "Archiving…")}
              </Text>
            }
          >
            <If
              when={ready() && (hovered() || menu())}
              else={
                <Text
                  style={{
                    fontSize: pointer ? 12 : 13,
                    color: colors.muted,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {waiting() ? prompt() : ageLabel(session().updatedAt, now(), t)}
                </Text>
              }
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                <Slot
                  name="sidebar.session.row.hover"
                  store={store}
                  owner={{ session: session(), sessionId: session().id }}
                />
                <Slot
                  name="sidebar.workspaces.session.row.action"
                  store={store}
                  owner={{ session: session(), sessionId: session().id }}
                />
                <If when={props.sidebar.archiving() === null}>
                  <Tool
                    compact
                    name={session().archived ? "unarchive" : "archive"}
                    testID="session-archive-inline"
                    label={session().archived ? t("取消归档", "Unarchive") : t("归档", "Archive")}
                    onPress={() => props.sidebar.archiveSession(session())}
                  />
                </If>
                <Menu
                  align="end"
                  margin={8}
                  {...menuPopup()}
                  onOpenChange={({ open }) => menu.set(open)}
                  trigger={
                    <Tool
                      compact
                      name="more-vertical"
                      label={t("会话操作", "Conversation actions")}
                    />
                  }
                >
                  <SessionActions sidebar={props.sidebar} session={session()} inlineArchive />
                </Menu>
              </View>
            </If>
          </If>
        </BaseButton>
      }
    >
      <Slot
        name="contextMenu.icon"
        store={store}
        entryKey={"session"}
        owner={{ session: session() }}
      />
      <Slot
        name="contextMenu.content"
        store={store}
        entryKey={"session"}
        owner={{ session: session() }}
      />
      <Slot
        name="sidebar.session.action"
        store={store}
        owner={{ session: session(), sessionId: session().id }}
      >
        <SessionActions sidebar={props.sidebar} session={session()} />
      </Slot>
    </ContextMenu>
  );
}

function GroupActions(props: { sidebar: Sidebar; group: Group }) {
  const { t, text, newChat, move, pinGroup, removeGroup, groups, options, setOptions } =
    props.sidebar;
  if (props.group.id === recentKey) {
    const archived = () => t("已归档工作区", "Archived workspaces");
    const entries = [
      { key: "hideOtherWorkspaces", label: () => t("隐藏其他工作区", "Hide other workspaces") },
      { key: "hideDefaultWorkspace", label: () => t("隐藏默认工作区", "Hide default workspace") },
    ] as const;
    return (
      <>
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
        <If when={props.sidebar.archivedWorkspaces().length > 0}>
          <Submenu
            offset={4}
            trigger={<SubmenuRow label={archived()} />}
            back={<SubmenuBack label={archived()} />}
          >
            <Each of={props.sidebar.archivedWorkspaces()} key={(group) => group.id}>
              {(group) => (
                <Action
                  label={t("恢复 " + group().name, "Restore " + group().name)}
                  onSelect={() => props.sidebar.archiveWorkspace(group().id, false)}
                />
              )}
            </Each>
          </Submenu>
        </If>
      </>
    );
  }
  const movable = (by: number) =>
    groups()[groups().findIndex((g) => g.id === props.group.id) + by]?.pinned ===
    props.group.pinned;
  return (
    <>
      <If when={props.group.workspace}>
        <Action label={text("action.newChat")} onSelect={() => newChat(props.group.workspace)} />
        <If when={!isSshPath(props.group.workspace?.path)}>
          <Action
            label={t("编辑工作区", "Edit workspace")}
            onSelect={() => props.sidebar.editingProject.set(props.group.workspace!)}
          />
        </If>
        <Action
          label={t("归档工作区", "Archive workspace")}
          onSelect={() => props.sidebar.archiveWorkspace(props.group.id, true)}
        />
      </If>
      <If when={!!props.sidebar.ssh && isSshPath(props.group.workspace?.path)}>
        <If when={activeRemote(props.group.workspace?.path)?.transfer}>
          <Action
            testID="workspace-upload"
            label={t("上传…", "Upload…")}
            onSelect={() => activeRemote(props.group.workspace?.path)?.transfer?.("upload", "")}
          />
          <Action
            testID="workspace-download"
            label={t("下载…", "Download…")}
            onSelect={() => activeRemote(props.group.workspace?.path)?.transfer?.("download", "")}
          />
        </If>
        <Action
          testID="workspace-connection"
          onSelect={() => props.sidebar.changeConnection(props.group)}
          label={
            activeRemote(props.group.workspace?.path)
              ? t("断开连接", "Disconnect")
              : t("重新连接", "Reconnect")
          }
        />
      </If>
      <Action
        label={props.group.pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")}
        onSelect={() => pinGroup(props.group)}
      />
      <Action label={t("上移", "Move up")} disabled={!movable(-1)} onSelect={() => move(props.group, -1)} />
      <Action label={t("下移", "Move down")} disabled={!movable(1)} onSelect={() => move(props.group, 1)} />
      <Separator />
      <Action label={props.group.folder ? t("移除分组", "Remove group") : t("移除项目", "Remove project")} danger onSelect={() => removeGroup(props.group)} />
    </>
  );
}

// Align the passive pin with the compact Tool replaced on hover and the sticky header action.
const groupActionWidth = pointer ? 22 : iconButtonLook().style.width;

type HeaderRow = Extract<TreeRow, { kind: "group" }>;
type BodyRow = Exclude<TreeRow, HeaderRow>;
type GroupCell = HeaderRow & { body: BodyRow[] };

// The native reveal needs a single clipping boundary for the whole section.
// Reveal at most a viewport of extra sessions, then recycle the rest as List rows.
function workspaceCells(rows: TreeRow[], limit: number, compactHistory: boolean) {
  const cells: (TreeRow | GroupCell)[] = [];
  let section: GroupCell | undefined;
  for (const row of rows) {
    if (row.kind === "group") {
      const reveal = row.key === recentKey || row.group.sessions.length <= limit;
      section = reveal ? { ...row, body: [] } : undefined;
      cells.push(section ?? row);
    } else if (!section) cells.push(row);
    else if (section.body.length < recentLimit + limit) section.body.push(row);
    else if (!compactHistory) cells.push(row);
    else if (row.kind === "more") section.body.push(row);
  }
  return cells;
}

function GroupRow(props: { sidebar: Sidebar; row: HeaderRow }) {
  const { t, text, newChat, showGroup } = props.sidebar;
  const group = () => props.row.group;
  const recent = () => group().id === recentKey;
  const popup = menuPopup({ minWidth: recent() ? 144 : undefined });
  const remote = () => isSshPath(group().workspace?.path);
  const latency = () => activeRemote(group().workspace?.path)?.latency();
  const bars = () => signalBars(latency());
  const status = () => {
    const value = latency();
    if (value === undefined) return t("未连接", "Disconnected");
    if (value === "reconnecting") return t("正在重新连接", "Reconnecting");
    if (value === "measuring") return t("已连接，正在测量延迟", "Connected, measuring latency");
    if (value === "timeout") return t("已连接，延迟测量超时", "Connected, latency check timed out");
    if (value === "unavailable") return t("已连接，暂无延迟数据", "Connected, latency unavailable");
    const ms = value === 0 ? "<1" : String(value);
    return t("已连接，延迟 " + ms + " ms", "Connected, latency " + ms + " ms");
  };
  const description = () =>
    remote() ? group().workspace!.name + " · " + status() : group().workspace?.path;
  const hovered = signal(false);
  const menu = signal(false);
  const showActions = () => hovered() || menu();
  const change = () => batch(() => showGroup(group().id, !props.row.open));
  function Header() {
    return (
      <BaseButton
        class="group"
        role="treeitem"
        testID={"sidebar-group-" + group().id}
        accessibilityLevel={1}
        expanded={props.row.open}
        accessibilityLabel={group().name}
        accessibilityDescription={description()}
        tooltip={remote() ? <Tip label={description()!} placement="right" /> : undefined}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onPress={change}
        style={{ ...rowStyle(menu()), paddingLeft: groupInset }}
        {...feedback()}
      >
        <If when={hovered()} else={
          <Glyph size={groupIconSize} name={recent() ? "history" : props.row.open ? "folder-open" : "folder"} />
        }>
          <View class="transition-transform duration-200 ease-out motion-reduce:transition-none group-aria-expanded:rotate-90 rtl:group-aria-expanded:-rotate-90">
            <Glyph size={groupIconSize} name="chevron" />
          </View>
        </If>
        <Text style={{ ...label(), color: recent() ? colors.muted : colors.text }}>{group().name}</Text>
        <If when={remote()}>
          <View
            testID={"ssh-signal-" + group().id}
            accessibilityLabel={status()}
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              gap: 1.5,
              height: 13,
              flexShrink: 0,
            }}
          >
            <Each of={[1, 2, 3, 4]} key={(level) => level}>
              {(level) => (
                <View
                  testID={"ssh-bar-" + (1 + level() * 3)}
                  class={
                    level() <= bars()
                      ? "bg-green-700 border-green-700 dark:bg-green-500 dark:border-green-500"
                      : latency() === "measuring"
                        ? "border-green-700 dark:border-green-500"
                        : "border-muted-foreground"
                  }
                  style={{
                    height: 1 + level() * 3,
                    width: 3,
                    borderRadius: 1,
                    borderWidth: 1,
                  }}
                />
              )}
            </Each>
          </View>
        </If>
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
                testID={recent() ? "recent-actions" : "workspace-actions-" + group().id}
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
  const pageSize = () => Math.ceil(windowSize().height / stride);
  const compactHistory = signal(false);
  const cells = computed(() => workspaceCells(rows(), pageSize(), compactHistory()));
  let restoreFrame: number | undefined;
  cleanup(() => {
    if (restoreFrame !== undefined) cancelAnimationFrame(restoreFrame);
  });
  function collapseRecent(close: () => void) {
    if (restoreFrame !== undefined) return;
    if (scrollY() !== 0) {
      scrollY.set(0);
      listRef?.scrollToOffset?.({ offset: 0, animated: false });
    }
    if (reduceMotion() || recentBodyCount() <= recentLimit + pageSize()) return close();
    // A deep scroll recycles both the reveal and the headers below it. Lay them
    // out together before closing so the headers move with the shrinking clip.
    compactHistory.set(true);
    restoreFrame = requestAnimationFrame(() => {
      listRef?.scrollToOffset?.({ offset: 0, animated: false });
      restoreFrame = requestAnimationFrame(() => {
        restoreFrame = undefined;
        batch(() => {
          if (recentRow()?.open) close();
          compactHistory.set(false);
        });
      });
    });
  }
  function Header(p: { row: HeaderRow }) {
    return (
      <If when={p.row.key === recentKey} else={<GroupRow sidebar={props.sidebar} row={p.row} />}>
        <View style={{ height: rowHeight }} />
      </If>
    );
  }
  function Body(p: { row: BodyRow }) {
    const row = () => p.row;
    const more = () => row() as Extract<TreeRow, { kind: "more" }>;
    return (
      <>
        <If when={row().kind === "session"}><SessionRow sidebar={props.sidebar} row={row() as Extract<TreeRow, { kind: "session" }>} /></If>
        <If when={row().kind === "more"}>
          <BaseButton testID="recent-more" expanded={expanded()}
            onPress={() => expanded() ? collapseRecent(() => expanded.set(false)) : expanded.set(true)}
            style={{ ...rowStyle(), paddingLeft: groupInset + groupIconSize + 6 }} {...feedback()}>
            <Text style={{ ...label(), color: colors.muted, fontSize: pointer ? 13 : 15 }}>
              {expanded() ? t("收起", "Show fewer") : t(`展开其余 ${more().remaining} 个`, `Show ${more().remaining} more`)}
            </Text>
          </BaseButton>
        </If>
        <If when={row().kind === "empty"}>
          <Text style={{ fontSize: 13, color: colors.muted, paddingLeft: 30, paddingVertical: 6 }}>{t("暂无会话", "No conversations yet")}</Text>
        </If>
      </>
    );
  }
  function Section(p: { row: GroupCell }) {
    // treeRows drops children immediately. Keep this group's last content while
    // the native clip closes, including when the user reverses partway through.
    const children = computed((previous: BodyRow[] | undefined) => p.row.open ? p.row.body : previous ?? []);
    const recent = p.row.key === recentKey;
    const preview = () => recent ? children().slice(0, recentLimit) : children();
    const full = () => children()[recentLimit]?.kind === "session";
    const extra = computed((previous: BodyRow[] | undefined) => recent && full()
      ? children().slice(recentLimit).filter(row => row.kind === "session") : previous ?? []);
    const more = () => children().find(row => row.kind === "more");
    return (
      <Collapsible open={p.row.open} reveal content={
        <>
          <View style={{ paddingTop: 2, gap: 2 }}>
            <Each of={preview()} key={row => row.key}>{row => <Body row={row()} />}</Each>
          </View>
          <If when={recent}>
            <Collapsible open={full()} reveal content={
              <View style={{ paddingTop: 2, gap: 2 }}>
                <Each of={extra()} key={row => row.key}>{row => <Body row={row()} />}</Each>
              </View>
            } />
            <If when={more()}>{row => <View style={{ paddingTop: 2 }}><Body row={row()} /></View>}</If>
          </If>
        </>
      }>
        <Header row={p.row} />
      </Collapsible>
    );
  }
  return (
    // Keep a group and its first session reachable in short drawers. While searching,
    // let the list shrink with the keyboard instead of pushing the footer offscreen.
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 2 * stride, minHeight: props.sidebar.searching() ? 0 : 2 * stride,
      position: "relative", overflow: "hidden" }}>
      <List ref={(r) => { listRef = r; }} testID="workspace-tree" role="tree" each={cells()} keyExtractor={(row) => row.key}
        estimatedItemSize={stride} class="flex-1" contentStyle={{ paddingHorizontal: 10, paddingBottom: 16, gap: 2 }}
        onScroll={(e) => scrollY.set(e.offset.y)}
        empty={<Text style={{ color: colors.muted, fontSize: 13, padding: 12 }}>{query().trim() ? t("没有匹配的会话", "No matching conversations") : t("暂无会话", "No conversations yet")}</Text>}>
        {row => (
          <View>
            <If when={"body" in row()} else={
              <If when={row().kind === "group"} else={<Body row={row() as BodyRow} />}>
                <Header row={row() as HeaderRow} />
              </If>
            }>
              <Each of={[row() as GroupCell]} key={group => group.key}>
                {group => <Section row={group()} />}
              </Each>
            </If>
          </View>
        )}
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
                if (value) props.sidebar.showGroup(id, true);
                else collapseRecent(() => props.sidebar.showGroup(id, false));
              },
            }}
            row={recentRow()!}
          />
        </View>
      </If>
    </View>
  );
}
