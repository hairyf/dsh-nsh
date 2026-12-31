import { cleanup, Clipboard, signal, Text, View } from "nsh";
import { Button, ContextMenu, Menu } from "nsh/base";
import { colors, menuPopup } from "../../../../client/components/gallery-ui";
import { requestArchive } from "../../../../client/app/features/sessions/archive";
import {
  Action,
  feedback,
  label,
  rowStyle,
  Tool,
} from "../../../../client/app/features/sessions/controls";
import {
  SidebarDialog,
  type Prompt,
} from "../../../../client/app/features/sessions/sidebar-dialog";
import { note, row } from "../../../../client/app/features/workspace/parts";
import { translator } from "../../../../client/app/pages/layout";
import type { WorkspaceResources } from "../../../../client/inject/workspace";
import type { RpcResult } from "../../../../client/shared/domain-types";
import { useSideHistory } from "../shared/history";
import type { SideActivity } from "../shared/rpc";
import { QueueIcon } from "./queue-icon";

export function SideActivities(p: Parameters<WorkspaceResources["renderSection"]>[0]) {
  const { store } = p;
  const t = translator(store);
  const history = useSideHistory(store, () => true);
  const prompt = signal<Prompt | null>(null);
  const archived = signal<SideActivity | null>(null);
  const busy = signal(false);
  const scope = store.deviceScope(),
    pid = store.runtime().dshPid,
    parent = store.activeSessionId();
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  const current = () =>
    mounted &&
    scope === store.deviceScope() &&
    pid === store.runtime().dshPid &&
    parent === store.activeSessionId();

  function rename(item: SideActivity) {
    prompt.set({
      title: t("重命名侧边对话", "Rename side conversation"),
      initial: item.title,
      action: t("保存", "Save"),
      async onConfirm(title) {
        if (!current()) return false;
        const result = await store.requestAsync<RpcResult<"sessions/rename">>("sessions/rename", {
          sessionId: item.id,
          title,
        });
        if (!current() || result.sessionId !== item.id) return false;
        history.sessions.update((list) =>
          list.map((s) => (s.id === item.id ? { ...s, title: result.title } : s)),
        );
        return true;
      },
    });
  }

  async function copy(item: SideActivity) {
    const ok = await Clipboard.writeText(item.id).then(
      (result) => result !== "failed",
      () => false,
    );
    if (current())
      store.showNotice(
        item.title,
        ok
          ? t("会话 ID 已复制", "Session ID copied")
          : t("复制失败，请重试", "Copy failed. Try again."),
        ok ? "success" : "error",
      );
  }

  async function archive(item: SideActivity, undo = false) {
    if (!current() || busy() || prompt()) return;
    busy.set(true);
    try {
      const review = await requestArchive(
        { ...item, archived: undo },
        t,
        (params) =>
          current()
            ? store.requestAsync<RpcResult<"sessions/archive">>("sessions/archive", params)
            : Promise.resolve(null),
        (id, value) => {
          if (!current()) return;
          if (value) p.close(id);
          archived.set(value ? item : null);
          void history.refresh();
        },
      );
      if (current()) prompt.set(review);
    } catch (e) {
      if (current()) store.showNotice(item.title, String(e), "error");
    } finally {
      busy.set(false);
    }
  }

  function Actions(props: { item: SideActivity }) {
    return (
      <>
        <Action label={t("重命名", "Rename")} onSelect={() => rename(props.item)} />
        <Action
          label={t("复制会话 ID", "Copy session ID")}
          onSelect={() => void copy(props.item)}
        />
        <Action
          label={t("归档", "Archive")}
          disabled={busy()}
          onSelect={() => void archive(props.item)}
        />
      </>
    );
  }

  return (
    <View testID="side-activities">
      <If
        when={!!history.sessions().length || !!archived() || !!history.error() || history.loading()}
      >
        <Text style={{ ...note(), paddingHorizontal: 9, paddingVertical: 6 }}>
          {t("侧边对话", "Side conversations")}
        </Text>
      </If>
      <If when={!!history.error()}>
        <Button style={rowStyle()} {...feedback()} onPress={() => void history.refresh()}>
          <Text style={label()}>{t("加载失败，重试", "Could not load. Retry")}</Text>
        </Button>
      </If>
      <Each of={history.sessions()} key={(s) => s.id}>
        {(item) => (
          <View style={{ ...row, gap: 0 }}>
            <ContextMenu
              {...menuPopup()}
              trigger={
                <Button
                  testID={"side-open-" + item().id}
                  style={{ ...rowStyle(), flex: 1 }}
                  {...feedback()}
                  onPress={() => p.open(item().id)}
                >
                  <QueueIcon
                    size={16}
                    tint={
                      item().state.startsWith("waiting")
                        ? colors.danger
                        : item().state === "running"
                          ? colors.accent
                          : colors.muted
                    }
                  />
                  <Text style={label()}>{item().title}</Text>
                </Button>
              }
            >
              <Actions item={item()} />
            </ContextMenu>
            <Menu
              align="end"
              margin={8}
              {...menuPopup()}
              trigger={
                <Tool compact name="more-vertical" label={t("会话操作", "Conversation actions")} />
              }
            >
              <Actions item={item()} />
            </Menu>
          </View>
        )}
      </Each>
      <If when={archived()}>
        {(item) => (
          <Button
            style={rowStyle()}
            {...feedback()}
            disabled={busy()}
            onPress={() => void archive(item(), true)}
          >
            <Text style={label()}>
              {t("已归档", "Archived")} · {item().title}
            </Text>
            <Text style={{ ...note(), color: colors.accent }}>{t("撤销", "Undo")}</Text>
          </Button>
        )}
      </If>
      <If when={prompt()}>
        {(value) => (
          <SidebarDialog prompt={value()} store={store} t={t} close={() => prompt.set(null)} />
        )}
      </If>
    </View>
  );
}
