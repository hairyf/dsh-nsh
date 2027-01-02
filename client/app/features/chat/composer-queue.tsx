import { computed, platform, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, Input, Menu } from "nsh/base";
import { Dialog } from "../../../components/native/dialog";
import { viewport } from "../../../components/native/zoom";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  focusRing,
  Icon,
  inputLook,
  menuHighlight,
  menuPopup,
  menuPressed,
  Tip,
} from "../../../components/gallery-ui";
import { pendingActions } from "../../../inject/actions";
import type { DshStore } from "../../../shared/app-store";
import type { QueuedMessage, RpcParams } from "../../../shared/domain-types";
import { withoutAppNotes } from "../../../shared/prompt-text";
import { Action, Glyph, Tool } from "../sessions/controls";
import { composerQueue } from "./chat-rows";
import { messageActionButton } from "./message-actions";
import { dockSurface } from "./composer-dock";

export function ComposerQueue(props: { store: DshStore }) {
  const { store } = props;
  const messages = computed(() => {
    const chat = store.transcript();
    return chat.sessionId && chat.sessionId === store.activeSessionId() ? composerQueue(chat) : [];
  });
  const zh = () => store.settings().lang === "zh-CN";
  return (
    <If when={messages().length > 0}>
      <View testID="composer-queue" style={{ ...dockSurface(14), padding: 4, flexShrink: 1 }}>
        <Scroll
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: viewport().height * 0.3, flexShrink: 1 }}
        >
          <View style={{ gap: 1 }}>
            <If when={!store.transcript().running && messages().some((q) => q.inboxId)}>
              <View class="flex-row items-center justify-between gap-2 px-2 py-1">
                <Text class="flex-1 text-xs text-muted-foreground">
                  {zh() ? "队列已暂停" : "Queue paused"}
                </Text>
                <Button
                  size="small"
                  variant="secondary"
                  label={zh() ? "继续" : "Resume"}
                  disabled={!store.canResumeQueue()}
                  onPress={store.resumeQueue}
                />
              </View>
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
  const hover = signal(false);
  const menu = signal(false);
  const busy = signal(false);
  const dialog = signal<"preview" | "edit" | "retry" | null>(null);
  const draft = signal("");
  const held = () => !!item().inboxId;
  const steer = () => store.transcript().running && item().slot === "next-turn";
  const blocked = () =>
    busy() || !store.runtime().connected || store.syncing() || !!store.syncError();
  const editable = () =>
    held() && !item().attachments.length && withoutAppNotes(item().text) === item().text;
  const visible = () => !platform.desktop || hover() || menu() || item().failed;
  const text = () => withoutAppNotes(item().text).trim();
  const files = () =>
    item().attachments.map((value, i) => {
      const part = value && typeof value === "object" && !Array.isArray(value) ? value : {};
      const file = part.attachment;
      if (file && typeof file === "object" && !Array.isArray(file) && typeof file.name === "string")
        return file.name;
      return t("附件 ", "Attachment ") + (i + 1);
    });
  const title = () =>
    dialog() === "edit"
      ? t("编辑消息", "Edit message")
      : dialog() === "retry"
        ? t("重试发送？", "Retry this message?")
        : t("消息预览", "Message preview");
  function edit() {
    draft.set(item().text);
    dialog.set("edit");
  }
  async function update(op: "edit" | "steer" | "remove" | "retry") {
    if (blocked() || store.deviceScope() !== device || store.activeSessionId() !== sessionId)
      return;
    const q = item();
    if (op === "edit" && (!editable() || !draft().trim())) return;
    if (op === "steer" && !steer()) return;
    const params: RpcParams<"sessions/updateQueue"> =
      op === "edit" ? { sessionId, id: q.id, op, text: draft() } : { sessionId, id: q.id, op };
    busy.set(true);
    try {
      const result = await store.sessionCommand("sessions/updateQueue", params);
      if (result !== null) dialog.set(null);
    } finally {
      busy.set(false);
    }
  }
  const button = messageActionButton;
  const more = () => t("排队消息操作", "Queued message actions");
  const remove = () => t("移出队列", "Remove from queue");
  return (
    <View
      class="flex-row items-center rounded-lg pl-2 pr-1 gap-1 hover:bg-muted"
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
    >
      <BaseButton
        testID={"queue-preview-" + item().id}
        accessibilityLabel={t("预览消息", "Preview message")}
        onPress={() => dialog.set("preview")}
        focusVisibleStyle={focusRing()}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: platform.desktop ? 30 : 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
        }}
      >
        <Icon
          name={item().failed ? "diagnostics" : item().slot === "next-step" ? "arrow-up" : "clock"}
          size={14}
          tint={item().failed ? colors.danger : colors.muted}
        />
        <If when={!!text()}>
          <Text class="flex-1 text-sm text-foreground" style={{ numberOfLines: 1 }}>
            {text().replace(/\s+/g, " ")}
          </Text>
        </If>
        <If when={files().length}>
          <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
            {t(files().length + " 个附件", "Attachments: " + files().length)}
          </Text>
        </If>
        <If when={!held() || item().slot === "next-step"}>
          <Text class="text-xs text-muted-foreground">
            {item().failed
              ? t("发送失败", "Failed")
              : held()
                ? t("实时引导", "Steering")
                : t("发送中…", "Sending…")}
          </Text>
        </If>
      </BaseButton>
      <If when={held() || item().failed}>
        <View
          class="flex-row items-center"
          style={{ opacity: visible() ? 1 : 0 }}
          focusWithinStyle={{ opacity: 1 }}
        >
          <If when={steer()}>
            <Button
              size="small"
              variant="ghost"
              label={t("引导", "Steer")}
              disabled={blocked()}
              onPress={() => void update("steer")}
            />
          </If>
          <If when={item().failed}>
            <Button
              size="small"
              variant="ghost"
              label={t("重试", "Retry")}
              disabled={blocked()}
              onPress={() => dialog.set("retry")}
            />
          </If>
          <If when={held()}>
            {pendingActions(store, item, button)}
            <Menu
              align="end"
              placement="top"
              offset={4}
              {...menuPopup()}
              onOpenChange={(event) => menu.set(event.open)}
              trigger={
                <View
                  accessibilityLabel={more()}
                  tooltip={<Tip label={more()} />}
                  style={button()}
                  hoverStyle={menuHighlight()}
                  activeStyle={menuPressed()}
                  focusVisibleStyle={focusRing()}
                >
                  <Glyph name="ellipsis" size={15} tint={colors.muted} />
                </View>
              }
            >
              <If when={editable()}>
                <Action
                  label={t("编辑消息", "Edit message")}
                  onSelect={edit}
                  disabled={blocked()}
                />
              </If>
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
          <BaseButton
            accessibilityLabel={remove()}
            tooltip={<Tip label={remove()} />}
            disabled={blocked()}
            style={button()}
            hoverStyle={menuHighlight()}
            activeStyle={menuPressed()}
            focusVisibleStyle={focusRing()}
            onPress={() => void update("remove")}
          >
            <Icon name="close" size={14} tint={colors.muted} />
          </BaseButton>
        </View>
      </If>
      <If when={!!dialog()}>
        <Dialog
          open
          role="dialog"
          animation="fade"
          closeOnEscape
          onCancel={() => dialog.set(null)}
          accessibilityLabel={title()}
          backdropStyle={backdrop()}
          onOpenChange={(e) => {
            if (!e.open) dialog.set(null);
          }}
          style={{ margin: "auto", width: 432, maxWidth: "90%", maxHeight: "80%" }}
        >
          <View style={{ ...dialogCard(), gap: 12, maxHeight: "100%" }}>
            <View class="flex-row items-center justify-between">
              <Text style={dialogTitle()}>{title()}</Text>
              <Tool
                testID="queue-dialog-close"
                name="close"
                label={t("关闭", "Close")}
                onPress={() => dialog.set(null)}
              />
            </View>
            <If when={dialog() === "retry"}>
              <Text style={dialogText()}>
                {t(
                  "无法确认是否已送达，请先检查对话。",
                  "Delivery was not confirmed. Check this chat before retrying.",
                )}
              </Text>
            </If>
            <If
              when={dialog() === "edit"}
              else={
                <Scroll style={{ flexShrink: 1 }}>
                  <View class="gap-2">
                    <If when={!!text()}>
                      <Text style={{ ...dialogText(), userSelect: "text" }}>{text()}</Text>
                    </If>
                    <Each of={files()}>
                      {(name) => <Text class="text-sm text-muted-foreground">{name()}</Text>}
                    </Each>
                  </View>
                </Scroll>
              }
            >
              <Input
                testID="queue-edit-input"
                autoFocus
                multiline
                {...inputLook({ multiline: true, style: { height: 120 } })}
                value={draft()}
                onChange={({ value }) => draft.set(value)}
                disabled={busy()}
              />
            </If>
            <View class="flex-row justify-end gap-2">
              <If when={dialog() !== "preview"}>
                <Button
                  size="small"
                  variant="ghost"
                  label={t("取消", "Cancel")}
                  onPress={() => dialog.set(null)}
                />
              </If>
              <If when={dialog() === "preview" && editable()}>
                <Button
                  size="small"
                  variant="secondary"
                  label={t("编辑消息", "Edit message")}
                  onPress={edit}
                />
              </If>
              <If when={dialog() === "edit"}>
                <Button
                  size="small"
                  label={t("保存", "Save")}
                  disabled={blocked() || !editable() || !draft().trim() || draft() === item().text}
                  onPress={() => void update("edit")}
                />
              </If>
              <If when={dialog() === "retry"}>
                <Button
                  size="small"
                  label={t("重试", "Retry")}
                  disabled={blocked()}
                  onPress={() => void update("retry")}
                />
              </If>
            </View>
          </View>
        </Dialog>
      </If>
    </View>
  );
}
