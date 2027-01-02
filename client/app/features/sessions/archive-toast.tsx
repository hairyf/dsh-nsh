import { computed, effect, platform } from "nsh";
import type { ToastEntry } from "nsh/base";
import { colors } from "../../../components/gallery-ui";
import { ActionToastStack, createActionToasts } from "../../../components/native/action-toast";
import type { DshStore } from "../../../shared/app-store";
import { restoreArchivedChat } from "../../../shared/archived-chats";
import { titleBarHeight } from "../../shell/chrome";
import { Glyph } from "./controls";

// The mobile drawer can close as soon as the selected chat is archived.
export function createArchiveToast(store: DshStore) {
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  const toasts = createActionToasts();
  const zh = () => store.settings().lang === "zh-CN";
  const onArchived = (id: string) => toasts.push(id, owner());

  effect(() => {
    for (const item of toasts.shown()) {
      if (item.status === "ending") continue;
      if (
        item.value !== owner() ||
        !store.engineReady() ||
        !store.sessions().some((row) => row.id === item.id && row.archived)
      ) {
        toasts.dismiss(item.id);
      }
    }
  });

  async function undo(item: ToastEntry) {
    if (item.value !== owner()) return;
    try {
      await restoreArchivedChat(store, item.id);
    } catch (error) {
      if (item.value !== owner()) return;
      store.showNotice(
        zh() ? "取消归档失败" : "Could not unarchive this chat",
        error instanceof Error ? error.message : String(error),
        "error",
      );
    }
  }

  function ArchiveToast() {
    return (
      <If when={toasts.shown().length}>
        <ActionToastStack
          toasts={toasts}
          testID="archive-toast"
          topInset={platform.desktop ? titleBarHeight() : 0}
          icon={() => <Glyph name="archive" size={14} tint={colors.text} />}
          title={zh() ? "已归档的聊天" : "Chat archived"}
          width={zh() ? 220 : 244}
          action={zh() ? "撤销" : "Undo"}
          close={zh() ? "关闭" : "Close"}
          onAction={undo}
        />
      </If>
    );
  }
  return { onArchived, ArchiveToast };
}
