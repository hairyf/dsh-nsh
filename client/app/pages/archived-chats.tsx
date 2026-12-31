import { cleanup, computed, signal, Text, View } from "nsh";
import { Button as NativeButton, Menu } from "nsh/base";
import {
  Button,
  Card,
  colors,
  Icon,
  iconButtonGlyph,
  menuPopup,
  plainRow,
  Spinner,
  Tip,
  toastText,
  toastTitle,
} from "../../components/gallery-ui";
import { linkLook } from "../../components/gallery-ui/look/nav";
import {
  canDeleteArchivedChat,
  canOpenArchivedChatDirectory,
  deleteArchivedChats,
  openArchivedChatDirectory,
  refreshArchivedChats,
  restoreArchivedChat,
} from "../../shared/archived-chats";
import type { SessionSummary } from "../../shared/domain-types";
import { Choice, Search } from "../features/providers/controls";
import { Action, Tool } from "../features/sessions/controls";
import { SidebarDialog, type Prompt } from "../features/sessions/sidebar-dialog";
import { workspaceGroups } from "../features/sessions/workspace-tree";
import { showAppNotice } from "../ui/notice-toast";
import { Actions, Note, Page, type PageProps, translator } from "./layout";

type Sort = "updatedAt" | "createdAt" | "title";

function timestamp(value: number) {
  return value && value < 1e12 ? value * 1000 : value || 0;
}

function archiveTime(row: SessionSummary, zh: boolean) {
  const stamp = timestamp(row.updatedAt || row.createdAt);
  if (!stamp) return "";
  const date = new Date(stamp);
  const pad = (n: number) => String(n).padStart(2, "0");
  const month = pad(date.getMonth() + 1),
    day = pad(date.getDate());
  const ymd =
    date.getFullYear() + (zh ? "年" + month + "月" + day + "日" : "-" + month + "-" + day);
  return ymd + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

export function ArchivedChatsPage(p: PageProps) {
  const scope = () =>
    JSON.stringify([p.store.deviceScope(), p.store.runtime().dshPid, p.store.engineReady()]);
  return (
    <Each of={[scope()]} key={(key) => key}>
      {() => <ArchiveView {...p} />}
    </Each>
  );
}

function ArchiveView(p: PageProps) {
  const store = p.store,
    t = translator(store);
  const query = signal("");
  const sort = signal<Sort>("updatedAt");
  const project = signal("all");
  const prompt = signal<Prompt | null>(null);
  const busy = signal(false);
  const error = signal("");
  const retry = signal<{ restore: string } | { remove: string[] } | null>(null);
  const deletionAvailable = signal(false);
  const loading = signal(store.engineReady());
  const disabled = () => busy() || loading() || !store.engineReady();
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  const rows = computed(() =>
    store.sessions().filter((s) => s.archived && s.projectionValues?.blank !== true),
  );
  const title = (row: SessionSummary) =>
    row.title.trim() ||
    row.cwd?.split(/[\\/]/).filter(Boolean).at(-1) ||
    t("未命名会话", "Untitled session");
  const groups = computed(() => {
    const groups = workspaceGroups(
      rows(),
      store.workspaces(),
      [],
      { archived: true, manual: false, pinned: [], order: [] },
      t("默认工作区", "Default workspace"),
    )
      .filter((group) => group.sessions.length)
      .map((group) => ({ id: group.id, name: group.name, sessions: group.sessions }));
    const grouped = new Set(groups.flatMap((g) => g.sessions.map((row) => row.id)));
    const rest = rows().filter((row) => !grouped.has(row.id));
    if (rest.length)
      groups.push({ id: "ungrouped", name: t("未分组", "Ungrouped"), sessions: rest });
    return groups;
  });
  const selected = computed(() =>
    groups().some((group) => group.id === project()) ? project() : "all",
  );
  const sorts = (): { value: Sort; title: string }[] => [
    { value: "updatedAt", title: t("更新时间", "Updated time") },
    { value: "createdAt", title: t("创建时间", "Created time") },
    { value: "title", title: t("按字母排序", "Alphabetical") },
  ];
  const visible = computed(() => {
    const key = sort(),
      term = query().trim().toLowerCase();
    const compare = (a: SessionSummary, b: SessionSummary) =>
      key === "title"
        ? title(a).toLowerCase().localeCompare(title(b).toLowerCase())
        : timestamp(b[key]) - timestamp(a[key]);
    const matches = groups()
      .filter((group) => selected() === "all" || selected() === group.id)
      .map((group) => {
        const members = group.sessions
          .filter(
            (row) =>
              !term ||
              [title(row), row.cwd, group.name].some((text) => text?.toLowerCase().includes(term)),
          )
          .sort(compare);
        return { ...group, members, anchor: members[key === "createdAt" ? members.length - 1 : 0] };
      })
      .filter((group) => group.members.length);
    return matches.sort((a, b) => compare(a.anchor, b.anchor));
  });
  async function load() {
    if (!mounted || !store.engineReady() || busy()) return;
    loading.set(true);
    deletionAvailable.set(false);
    error.set("");
    try {
      const access = await refreshArchivedChats(store);
      if (mounted) deletionAvailable.set(access.canDelete);
    } catch {
      if (mounted) error.set(t("无法读取已归档的聊天。", "Could not load archived chats."));
    } finally {
      if (mounted) loading.set(false);
    }
  }
  queueMicrotask(() => void load());
  async function restore(row: SessionSummary) {
    if (disabled()) return;
    busy.set(true);
    error.set("");
    retry.set(null);
    try {
      await restoreArchivedChat(store, row.id);
    } catch (err) {
      if (mounted) {
        retry.set({ restore: row.id });
        error.set(
          t("取消归档失败。", "Could not unarchive this chat. ") +
            failureReason(err instanceof Error ? err.message : String(err)),
        );
      }
    } finally {
      if (mounted) busy.set(false);
    }
  }
  async function openDirectory(id: string) {
    try {
      await openArchivedChatDirectory(store, id);
    } catch (err) {
      if (mounted)
        showAppNotice(
          t("打开目录失败", "Failed to open directory"),
          failureReason(err instanceof Error ? err.message : String(err)),
        );
    }
  }
  const deletable = (row: SessionSummary) =>
    deletionAvailable() && canDeleteArchivedChat(store, row);
  const unavailable = () =>
    !loading() &&
    !error() &&
    !deletionAvailable() &&
    rows().some((row) => canDeleteArchivedChat(store, row));
  const failureReason = (reason: string) => {
    if (reason === "session/writer-held")
      return t(
        "聊天仍在使用中，请关闭正在写入此聊天的窗口或终端后重试。",
        "Close the window or terminal writing to this chat and try again.",
      );
    if (reason === "session/active")
      return t("请先停止仍在运行的任务。", "Stop the running work first.");
    if (reason === "session/archive-missing")
      return t("未找到此聊天的本地数据目录。", "The local folder for this chat was not found.");
    if (reason === "session/delete-mismatch" || reason === "session/restore-mismatch")
      return t(
        "内核未确认操作结果，请重新检查归档列表。",
        "The runtime did not confirm the change. Check the archive again.",
      );
    if (reason === "session/archive-failed")
      return t(
        "内核未能完成归档操作，请刷新后重试。",
        "The runtime could not update the archive. Refresh and try again.",
      );
    if (reason === "session/not-archived" || reason === "session/archive-changed")
      return t("归档状态已变更，请重新加载。", "The archive changed. Reload the list.");
    if (reason === "session/host-changed")
      return t("连接的内核已更改。", "The connected runtime changed.");
    return reason;
  };
  async function retryAction() {
    const action = retry();
    // A lost acknowledgement may mean the host already deleted a row. Refresh
    // the inventory before offering a new confirmation for the remaining ids.
    await load();
    if (!mounted || error() || !action) return;
    if ("restore" in action) {
      const row = rows().find((item) => item.id === action.restore);
      if (row) await restore(row);
      return;
    }
    if (!deletionAvailable()) return;
    const ids = new Set(action.remove);
    const remaining = rows().filter((row) => ids.has(row.id) && deletable(row));
    confirmDelete(remaining.length === 1 ? "single" : "retry", remaining);
  }
  function confirmDelete(
    kind: "all" | "single" | "group" | "retry",
    sessions: SessionSummary[],
    name?: string,
  ) {
    const ids = sessions.filter(deletable).map((row) => row.id);
    if (!ids.length || disabled()) return;
    const confirmation = {
      single: {
        title: t("删除已归档聊天？", "Delete archived chat?"),
        description: t(
          "这将永久删除已归档聊天。",
          "This will permanently delete the archived chat.",
        ),
      },
      all: {
        title: t("删除所有已归档本地聊天？", "Delete all archived chats?"),
        description: t(
          "这将永久删除所有本地已归档聊天记录。",
          "This will permanently delete all locally archived chat records.",
        ),
      },
      group: {
        title: t("删除该项目中的所有聊天？", "Delete all chats in this project?"),
        description: t(
          "这将永久删除「" + name + "」中的 " + ids.length + " 条本地已归档聊天。",
          "This will permanently delete " +
            ids.length +
            ' locally archived chats in "' +
            name +
            '".',
        ),
      },
      retry: {
        title: t("重试删除归档聊天？", "Retry deleting archived chats?"),
        description: t(
          "这将永久删除剩余的 " + ids.length + " 条已归档聊天。",
          "This will permanently delete the remaining " + ids.length + " archived chats.",
        ),
      },
    }[kind];
    prompt.set({
      ...confirmation,
      details: kind === "single" || kind === "retry" ? sessions.map(title).join("\n") : undefined,
      action: t("删除", "Delete"),
      onConfirm: async () => {
        if (!mounted || disabled()) return false;
        busy.set(true);
        error.set("");
        retry.set(null);
        try {
          const result = await deleteArchivedChats(store, ids);
          if (mounted && result.failed) {
            retry.set({ remove: result.failures.map((f) => f.id) });
            if (
              result.failures.some(
                (f) =>
                  f.reason === "session/archive-unavailable" ||
                  f.reason === "session/delete-unavailable",
              )
            ) {
              deletionAvailable.set(false);
            } else {
              const reasons = [...new Set(result.failures.map((f) => failureReason(f.reason)))];
              error.set(
                t(
                  "有 " + result.failed + " 条聊天未能删除。",
                  result.failed === 1
                    ? "Could not delete 1 archived chat. "
                    : "Could not delete " + result.failed + " archived chats. ",
                ) + reasons.join(" · "),
              );
            }
          }
        } catch (err) {
          if (mounted) {
            retry.set({ remove: ids });
            error.set(
              t("删除失败。", "Could not delete archived chats. ") +
                failureReason(err instanceof Error ? err.message : String(err)),
            );
          }
        } finally {
          if (mounted) busy.set(false);
        }
        return true;
      },
    });
  }
  const canOpen = (row: SessionSummary) =>
    row.backend === "dsh" && canOpenArchivedChatDirectory(store);
  const restoreLabel = () => t("取消归档", "Unarchive");
  const projectLabel = () => t("所有项目", "All projects");
  const toolbarWidth = signal(0);
  const separateFilters = () => toolbarWidth() ? toolbarWidth() < 520 : p.compact;
  const pickerStyle = () => separateFilters()
    ? { flexGrow: 1, flexBasis: 140, minWidth: 0 }
    : { maxWidth: 220, minWidth: 0 };
  return (
    <Page
      id="settings-archive"
      compact={p.compact}
      title={t("已归档", "Archived")}
      actions={
        <If when={rows().some(deletable)}>
          <Button
            variant="danger"
            icon="trash"
            testID="archive-delete-all"
            label={t("全部删除", "Delete all")}
            disabled={disabled()}
            onPress={() => confirmDelete("all", rows())}
          />
        </If>
      }
      toolbar={
        <View
          testID="archive-toolbar"
          onLayout={({ bounds }) => toolbarWidth.set(bounds.size.width)}
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            paddingVertical: 8,
            backgroundColor: colors.background,
          }}
        >
          <View style={{ flexBasis: 220, flexGrow: 1, minWidth: 0 }}>
            <Search
              testID="archive-search"
              hint={t("搜索已归档的聊天", "Search archived chats")}
              value={query()}
              change={query.set}
            />
          </View>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              width: separateFilters() ? "100%" : undefined,
              maxWidth: "100%",
            }}
          >
            <View testID="archive-sort" style={pickerStyle()}>
              <Choice
                settings
                label={t("排序方式", "Sort by")}
                value={sort()}
                items={sorts()}
                change={(value) => sort.set(value as Sort)}
              />
            </View>
            <View testID="archive-project" style={pickerStyle()}>
              <Choice
                settings
                label={projectLabel()}
                value={selected()}
                items={[
                  { value: "all", title: projectLabel() },
                  ...groups().map((group) => ({ value: group.id, title: group.name })),
                ]}
                change={project.set}
              />
            </View>
          </View>
        </View>
      }
    >
      <If when={!store.engineReady()}>
        <Note
          text={t("连接设备后可查看已归档的聊天。", "Connect to a device to view archived chats.")}
        />
      </If>
      <If when={loading()}>
        <Actions>
          <Spinner {...iconButtonGlyph()} />
          <Note text={t("正在加载已归档的聊天…", "Loading archived chats…")} />
        </Actions>
      </If>
      <If when={error() || unavailable()}>
        <View testID="archive-feedback" style={{ gap: 8, alignItems: "flex-start" }}>
          <Note
            error={!!error()}
            text={
              error() ||
              t(
                "当前内核未加载归档删除功能。请更新 DSH NSH，完全退出所有共用该内核的窗口和终端，重启后再试。",
                "This runtime does not support deleting archived chats. Update DSH NSH, close all windows and terminals sharing this runtime, then restart and check again.",
              )
            }
          />
          <Button
            testID="archive-retry"
            variant="secondary"
            label={unavailable() ? t("重新检查", "Check again") : t("重试", "Retry")}
            disabled={disabled()}
            onPress={() => void retryAction()}
          />
        </View>
      </If>
      <If when={!disabled() && !error() && !visible().length}>
        <View style={{ alignItems: "center", paddingVertical: 32 }}>
          <Note
            text={
              query().trim()
                ? t("没有匹配的聊天", "No matching chats")
                : t("没有已归档的聊天", "No archived chats")
            }
          />
        </View>
      </If>
      <Each of={visible()} key={(group) => group.id}>
        {(group) => (
          <View testID={"archive-group-" + group().id} style={{ gap: 8 }}>
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 }}
            >
              <Icon name="folder-open" {...iconButtonGlyph()} />
              <Text style={{ ...toastTitle(), flex: 1, minWidth: 0, numberOfLines: 1 }}>
                {group().name}
              </Text>
              <Note
                text={
                  group().members.length +
                  t(" 个聊天", group().members.length === 1 ? " chat" : " chats")
                }
              />
              <If when={group().sessions.some(deletable)}>
                <Menu
                  align="end"
                  margin={8}
                  offset={4}
                  {...menuPopup()}
                  trigger={
                    <Tool
                      testID={"archive-menu-" + group().id}
                      name="more-vertical"
                      label={t("项目操作", "Project actions")}
                      disabled={disabled()}
                    />
                  }
                >
                  <Action
                    danger
                    label={t("删除项目中的全部会话", "Delete all chats in project")}
                    onSelect={() => confirmDelete("group", group().sessions, group().name)}
                  />
                </Menu>
              </If>
            </View>
            <Card flush>
              <Each of={group().members} key={(row) => row.id}>
                {(row, index) => (
                  <View
                    testID={"archive-row-" + row().id}
                    style={{
                      ...plainRow({ first: index() === 0 }),
                      flexWrap: "wrap",
                      minHeight: 64,
                      paddingHorizontal: 16,
                      paddingVertical: 14,
                      gap: 12,
                    }}
                  >
                    <View style={{ flexGrow: 1, flexBasis: 155, minWidth: 0, gap: 4 }}>
                      <If
                        when={canOpen(row())}
                        else={
                          <Text style={{ ...toastTitle(), numberOfLines: 1 }}>{title(row())}</Text>
                        }
                      >
                        <NativeButton
                          testID={"archive-open-" + row().id}
                          {...linkLook()}
                          accessibilityLabel={
                            t("打开目录", "Open directory") + " · " + title(row())
                          }
                          tooltip={<Tip label={t("打开目录", "Open directory")} />}
                          onPress={() => void openDirectory(row().id)}
                        >
                          <Text
                            class="group-hover:underline"
                            style={{ ...toastTitle(), flexShrink: 1, numberOfLines: 1 }}
                          >
                            {title(row())}
                          </Text>
                        </NativeButton>
                      </If>
                      <Text testID={"archive-date-" + row().id} style={toastText()}>
                        {archiveTime(row(), store.settings().lang === "zh-CN")}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", marginLeft: "auto" }}>
                      <If when={deletable(row())}>
                        <Tool
                          name="trash"
                          testID={"archive-delete-" + row().id}
                          label={t("删除此会话", "Delete this session")}
                          disabled={disabled()}
                          onPress={() => confirmDelete("single", [row()])}
                        />
                      </If>
                      <Button
                        testID={"archive-restore-" + row().id}
                        size="small"
                        variant="secondary"
                        label={restoreLabel()}
                        disabled={disabled()}
                        onPress={() => void restore(row())}
                      />
                    </View>
                  </View>
                )}
              </Each>
            </Card>
          </View>
        )}
      </Each>
      <If when={prompt()}>
        {(current) => (
          <SidebarDialog prompt={current()} store={store} t={t} close={() => prompt.set(null)} />
        )}
      </If>
    </Page>
  );
}
