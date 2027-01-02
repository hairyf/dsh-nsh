import { LucideIcon } from "../../../../client/components/gallery-ui/toast-icons";
import { effect, keymap, Scroll, Text, View, windowSize, type ViewRef, type ViewStyle } from "nsh";
import { Button as BaseButton, Popover } from "nsh/base";
import {
  Button,
  buttonLabel,
  buttonLook,
  colors,
  dialogText,
  focusRing,
  insetSurface,
  menuHighlight,
  menuItemLabel,
  menuItemLook,
  menuItemNote,
  menuPressed,
  popoverLook,
  Tip,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../client/shared/app-store";
import { withoutAppNotes } from "../../../../client/shared/prompt-text";
import type { ActionExtension } from "@dsh-nsh/extensions";
import type { Target } from "../shared/engine";
import { capability, rewindController } from "../shared/controller";

const engines = new WeakMap<DshStore, ReturnType<typeof capability>>();

function action(store: DshStore, item: () => Target, button: () => ViewStyle) {
  const { t, label, pending, identity, open, impact, plan, error, blocked, files, canRestore, hint, close, load, run } =
    rewindController(store, item, engines.get(store));

  let chat: ViewRef | undefined;
  let both: ViewRef | undefined;
  let confirm: ViewRef | undefined;
  let onFiles = false;
  effect(() => {
    if (!open()) return;
    if (impact() || pending()) {
      queueMicrotask(() => confirm?.focus());
    } else if (plan()) {
      queueMicrotask(() => chat?.focus());
      const move = () => (onFiles || !canRestore() ? chat : both)?.focus();
      return keymap.bind({ up: move, down: move }, { when: "always", overFocused: true });
    }
  });
  const back = () => { impact.set(false); };
  return {
    active: open,
    render: () => (
      <If when={!!identity()}>
        <Popover placement="bottom" align="end" margin={8} offset={4} open={open()}
          onOpenChange={event => {
            if (event.open) { onFiles = false; void load(); }
            else if (event.reason === "cancel" && impact()) back();
            else close();
          }}
          trigger={
            <BaseButton
              testID="rewind-message"
              accessibilityLabel={label()}
              tooltip={<Tip label={label()} />}
              disabled={blocked()}
              style={button()}
              hoverStyle={menuHighlight()}
              activeStyle={menuPressed()}
              focusVisibleStyle={focusRing()}
            >
              <LucideIcon name="undo-2" size={14} tint={colors.muted} />
            </BaseButton>
          }
          popupStyle={popoverLook({ width: Math.min(300, windowSize().width - 76) })}
        >
          <If when={!impact()}>
            <View style={{ gap: 4 }}>
              <Text style={toastTitle()}>{pending() ? t("撤回这条插话？", "Withdraw this queued message?") : t("撤回到这条消息", "Rewind to this message")}</Text>
              <Text style={{ ...dialogText(), numberOfLines: 2 }}>{withoutAppNotes(item().text).trim() || t("仅附件", "Attachments only")}</Text>
            </View>
            <If when={pending()}>
              <Text style={dialogText()}>{t("撤回这条及之后的插话，当前回复会继续生成。", "Withdraw this and later queued messages while the reply continues.")}</Text>
            </If>
            <If when={!!error()}>
              <Text style={dialogText()}>{error()}</Text>
              <Button label={t("重试", "Retry")} variant="ghost" size="small" onPress={() => void load()} />
            </If>
            <If when={!pending() && !error()}>
              <BaseButton
                ref={(node) => {
                  chat = node;
                }}
                onFocusIn={() => {
                  onFiles = false;
                }}
                {...menuItemLook({ tall: true })}
                disabled={!plan() || blocked()}
                onPress={() => void run()}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={menuItemLabel()}>{t("仅撤回对话", "Rewind conversation only")}</Text>
                  <Text style={menuItemNote()}>{store.transcript().running ? t("停止当前回复并撤回后续对话", "Stop this reply and rewind the conversation") : t("撤回这条消息及之后的对话", "Remove this message and all replies after it")}</Text>
                </View>
              </BaseButton>
              <BaseButton
                ref={(node) => {
                  both = node;
                }}
                onFocusIn={() => {
                  onFiles = true;
                }}
                {...menuItemLook({ tall: true })}
                disabled={!canRestore() || blocked()}
                onPress={() => impact.set(true)}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={menuItemLabel()}>{t("撤回对话和文件", "Rewind conversation and files")}</Text>
                  <Text style={menuItemNote()}>{hint()}</Text>
                </View>
              </BaseButton>
            </If>
          </If>
          <If when={impact()}>
            <Scroll style={{ ...insetSurface(), maxHeight: Math.min(260, windowSize().height * 0.35), flexShrink: 1 }} contentStyle={{ padding: 10, gap: 6 }}>
              <Each of={files()?.changes ?? []} key="index">{change => (
                <Text style={dialogText()}>{(change().action === "delete" ? t("删除", "Delete") : t("恢复", "Restore")) + " " + change().path}</Text>
              )}</Each>
              <Each of={files()?.skipped ?? []} key="index">{file => <Text style={dialogText()}>{t("跳过", "Skip") + " " + file().path}</Text>}</Each>
            </Scroll>
          </If>
          <If when={impact() || pending()}>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button size="small" variant="ghost" label={pending() ? t("取消", "Cancel") : t("返回", "Back")} onPress={() => pending() ? close() : back()} />
              <BaseButton
                ref={(node) => {
                  confirm = node;
                }}
                disabled={blocked()}
                {...buttonLook("primary", { size: "small" })}
                onPress={() => void run(impact())}
              >
                <Text style={buttonLabel("primary", { size: "small" })}>{t("确认撤回", "Confirm rewind")}</Text>
              </BaseButton>
            </View>
          </If>
        </Popover>
      </If>
    ),
  };
}

export const rewindActions: ActionExtension = {
  watch(store) { engines.set(store, capability(store)); },
  message: action,
  pending(store, item, button) {
    return action(store, item, button).render();
  },
};
