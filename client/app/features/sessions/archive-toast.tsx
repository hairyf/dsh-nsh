import { computed, effect, platform, signal } from "nsh";
import { colors } from "../../../components/gallery-ui";
import { ActionToast } from "../../../components/native/action-toast";
import type { DshStore } from "../../../shared/app-store";
import { restoreArchivedChat } from "../../../shared/archived-chats";
import { titleBarHeight } from "../../shell/chrome";
import { Glyph } from "./controls";

type ArchivedChat = { id: string; owner: string };

// The mobile drawer can close as soon as the selected chat is archived.
export function createArchiveToast(store: DshStore) {
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  const latest = signal<ArchivedChat | null>(null);
  const zh = () => store.settings().lang === "zh-CN";
  const dismiss = () => latest.set(null);
  const onArchived = (id: string) => latest.set({ id, owner: owner() });

  effect(() => {
    const item = latest();
    if (!item) return;
    if (
      item.owner !== owner() ||
      !store.engineReady() ||
      !store.sessions().some((row) => row.id === item.id && row.archived)
    ) {
      dismiss();
    }
  });

  async function undo(item: ArchivedChat) {
    if (item !== latest() || item.owner !== owner()) return;
    dismiss();
    try {
      await restoreArchivedChat(store, item.id);
    } catch (error) {
      if (item.owner !== owner()) return;
      store.showNotice(
        zh() ? "取消归档失败" : "Could not unarchive this chat",
        error instanceof Error ? error.message : String(error),
        "error",
      );
    }
  }

  function ArchiveToast() {
    return (
      <Each of={latest() ? [latest()!] : []}>
        {(item) => (
          <ActionToast
            testID="archive-toast"
            topInset={platform.desktop ? titleBarHeight() : 0}
            icon={<Glyph name="archive" size={14} tint={colors.text} />}
            title={zh() ? "已归档的聊天" : "Chat archived"}
            width={zh() ? 220 : 244}
            action={zh() ? "撤销" : "Undo"}
            close={zh() ? "关闭" : "Close"}
            onAction={() => void undo(item())}
            onDismiss={() => {
              if (latest() === item()) dismiss();
            }}
          />
        )}
      </Each>
    );
  }
  return { onArchived, ArchiveToast };
}
