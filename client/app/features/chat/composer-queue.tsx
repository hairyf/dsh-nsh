import { computed, Image, platform, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, Menu } from "nsh/base";
import { Dialog } from "../../../components/native/dialog";
import { viewport } from "../../../components/native/zoom";
import {
  alpha,
  backdrop,
  isDark,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  focusRing,
  menuPopup,
  menuPressed,
} from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import type { QueuedMessage, RpcParams } from "../../../shared/domain-types";
import { withoutAppNotes } from "../../../shared/prompt-text";
import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { Action } from "../sessions/controls";
import { composerQueue } from "./chat-rows";
import { messageActionButton } from "./message-actions";
import { attachmentSource } from "../../../shared/attachment-source";
import { queuedFile } from "../../../shared/queued-files";

export function ComposerQueue(props: { store: DshStore }) {
  const { store } = props;
  const messages = computed(() => {
    const chat = store.transcript();
    return chat.sessionId && chat.sessionId === store.activeSessionId() ? composerQueue(chat) : [];
  });
  const zh = () => store.settings().lang === "zh-CN";
  return (
    <If when={messages().length > 0}>
      <View
        testID="composer-queue"
        style={{
          borderRadius: 16,
          borderCurve: "continuous",
          backgroundColor: isDark()
            ? `color-mix(in srgb, ${colors.surface} 62%, ${colors.background})`
            : `color-mix(in srgb, ${colors.text} 1.5%, ${colors.surface})`,
          borderColor: alpha(colors.text, 0.055),
          borderWidth: 1,
          marginHorizontal: 12,
          padding: 3,
          paddingBottom: 15,
          marginBottom: platform.desktop ? -17 : -19,
          flexShrink: 1,
        }}
      >
        <Scroll
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: viewport().height * 0.3, flexShrink: 1 }}
        >
          <View style={{ gap: 1 }}>
            <If when={!store.transcript().running && messages().some((q) => q.inboxId)}>
              <Text class="px-2 py-1 text-xs text-muted-foreground">
                {zh() ? "队列已暂停" : "Queue paused"}
              </Text>
            </If>
            <Each
              of={messages()}
              key={(q) =>
                JSON.stringify([store.deviceScope(), store.activeSessionId(), q.requestId || q.id])
              }
            >
              {(item) => <QueueRow store={store} item={item} />}
            </Each>
          </View>
        </Scroll>
      </View>
    </If>
  );
}

function QueueRow(props: { store: DshStore; item: () => QueuedMessage }) {
  const { store, item } = props;
  const sessionId = store.activeSessionId()!;
  const device = store.deviceScope();
  const t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const busy = signal(false);
  const confirmRetry = signal(false);
  const held = () => !!item().inboxId;
  const steer = () => store.transcript().running && item().slot === "next-turn";
  const blocked = () =>
    busy() ||
    store.recalling?.() ||
    !store.runtime().connected ||
    store.syncing() ||
    !!store.syncError();
  const text = () => withoutAppNotes(item().text).trim();
  const files = computed(() => {
    const recent = store.recentFiles(item().requestId);
    return item().attachments.map((block, i) => {
      const entry = queuedFile(block, recent[i]);
      const file = entry?.file;
      const image = file && file.kind !== "file";
      return {
        id: entry?.attachmentId ?? "",
        path: null,
        name: file?.name || t("附件 ", "Attachment ") + (i + 1),
        mediaType: file?.mediaType ?? "",
        sizeBytes: file?.size ?? 0,
        image: !!image,
        local: image && file.data ? "data:" + file.mediaType + ";base64," + file.data : "",
      };
    });
  });
  function Attachment(p: { file: () => ReturnType<typeof files>[number] }) {
    const { file } = p;
    const { src } = attachmentSource(store, file, () =>
      file().image && !file().local ? item().inboxId : null,
    );
    const url = () => file().local || src();
    return (
      <If
        when={!!url()}
        else={<LucideIcon name={file().image ? "image" : "file"} size={18} tint={colors.muted} />}
      >
        <View
          testID={"queue-thumbnail-" + file().id}
          style={{
            width: 24,
            height: 24,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 4,
            overflow: "hidden",
          }}
        >
          <Image src={url()} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </View>
      </If>
    );
  }
  const title = () => t("重试发送？", "Retry this message?");
  function edit() {
    if (blocked() || store.deviceScope() !== device || store.activeSessionId() !== sessionId)
      return;
    if (held() && !store.sending()) void store.recallQueued(item());
  }
  async function update(op: "steer" | "remove" | "retry") {
    if (blocked() || store.deviceScope() !== device || store.activeSessionId() !== sessionId)
      return;
    const q = item();
    if (op === "steer" && !steer()) return;
    const params: RpcParams<"sessions/updateQueue"> = { sessionId, id: q.id, op };
    busy.set(true);
    try {
      const result = await store.sessionCommand("sessions/updateQueue", params);
      if (result !== null) confirmRetry.set(false);
    } finally {
      busy.set(false);
    }
  }
  const button = messageActionButton;
  const more = () => t("排队消息操作", "Queued message actions");
  const remove = () => t("移出队列", "Remove from queue");
  return (
    <View class="flex-row items-center rounded-lg pl-2 pr-1 gap-1">
      <BaseButton
        testID={"queue-edit-" + item().id}
        accessibilityLabel={
          t("编辑消息", "Edit message") +
          " · " +
          (text() ||
            files()
              .map((f) => f.name)
              .join(", "))
        }
        disabled={!held() || blocked() || store.sending()}
        onPress={edit}
        focusVisibleStyle={focusRing()}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: platform.desktop ? 34 : 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
        }}
      >
        <LucideIcon
          name={item().failed ? "circle-alert" : "list-end"}
          size={14}
          tint={item().failed ? colors.danger : colors.muted}
        />
        <Each of={files()} key="index">
          {(file) => <Attachment file={file} />}
        </Each>
        <If when={!!text() || (files().length > 0 && !files()[0].image)}>
          <Text
            class="flex-1 text-sm text-foreground"
            style={{ numberOfLines: 1, fontWeight: "500" }}
          >
            {text().replace(/\s+/g, " ") || files()[0]?.name}
          </Text>
        </If>

        <If when={!held()}>
          <Text class="text-xs text-muted-foreground">
            {item().failed ? t("发送失败", "Failed") : t("发送中…", "Sending…")}
          </Text>
        </If>
      </BaseButton>
      <If when={held() || item().failed}>
        <View class="flex-row items-center">
          <If when={steer()}>
            <BaseButton
              accessibilityLabel={t("引导", "Steer")}
              disabled={blocked()}
              onPress={() => void update("steer")}
              style={{
                ...button(),
                width: "auto",
                paddingHorizontal: 7,
                gap: 4,
                flexDirection: "row",
              }}
              activeStyle={menuPressed()}
              focusVisibleStyle={focusRing()}
            >
              <LucideIcon name="corner-down-right" size={14} tint={colors.muted} />
              <Text class="text-xs text-muted-foreground">{t("引导", "Steer")}</Text>
            </BaseButton>
          </If>
          <If when={item().failed}>
            <BaseButton
              disabled={blocked()}
              onPress={() => confirmRetry.set(true)}
              style={{ ...button(), width: "auto", paddingHorizontal: 7 }}
              focusVisibleStyle={focusRing()}
            >
              <Text class="text-xs text-muted-foreground">{t("重试", "Retry")}</Text>
            </BaseButton>
          </If>
          <BaseButton
            accessibilityLabel={remove()}
            disabled={blocked()}
            style={button()}

            activeStyle={menuPressed()}
            focusVisibleStyle={focusRing()}
            onPress={() => void update("remove")}
          >
            <LucideIcon name="trash-2" size={16} tint={colors.muted} />
          </BaseButton>
          <If when={held()}>
            <Menu
              align="end"
              placement="top"
              offset={4}
              {...menuPopup()}
              trigger={
                <View
                  accessibilityLabel={more()}
                  style={button()}

                  activeStyle={menuPressed()}
                  focusVisibleStyle={focusRing()}
                >
                  <LucideIcon name="ellipsis" size={15} tint={colors.muted} />
                </View>
              }
            >
              <Action
                label={t("编辑消息", "Edit message")}
                onSelect={edit}
                disabled={blocked() || store.sending()}
              />
              <Action
                label={
                  store.sendMode() === "queue"
                    ? t("关闭排队", "Turn off queueing")
                    : t("开启排队", "Turn on queueing")
                }
                onSelect={() =>
                  store.sendMode.set(store.sendMode() === "queue" ? "steer" : "queue")
                }
              />
            </Menu>
          </If>
        </View>
      </If>
      <If when={confirmRetry()}>
        <Dialog
          open
          role="dialog"
          animation="fade"
          closeOnEscape
          onCancel={() => confirmRetry.set(false)}
          accessibilityLabel={title()}
          backdropStyle={backdrop()}
          onOpenChange={(e) => {
            if (!e.open) confirmRetry.set(false);
          }}
          style={{ margin: "auto", width: 432, maxWidth: "90%", maxHeight: "80%" }}
        >
          <View style={{ ...dialogCard(), gap: 12, maxHeight: "100%" }}>
            <View class="flex-row items-center justify-between">
              <Text style={dialogTitle()}>{title()}</Text>
            </View>
            <Text style={dialogText()}>
              {t(
                "无法确认是否已送达，请先检查对话。",
                "Delivery was not confirmed. Check this chat before retrying.",
              )}
            </Text>
            <View class="flex-row justify-end gap-2">
              <Button
                size="small"
                variant="ghost"
                label={t("取消", "Cancel")}
                onPress={() => confirmRetry.set(false)}
              />
              <Button
                size="small"
                label={t("重试", "Retry")}
                disabled={blocked()}
                onPress={() => void update("retry")}
              />
            </View>
          </View>
        </Dialog>
      </If>
    </View>
  );
}
