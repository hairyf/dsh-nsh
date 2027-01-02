import { ChatLayout } from "./layout";
import { Slot } from "../../../inject/slots";
import { cleanup, Clipboard, signal, Text, View, type ViewStyle } from "nsh";
import { Button as BaseButton, Menu, MenuItem } from "nsh/base";
import {
  colors,
  focusRing,
  Icon,
  type IconName,
  menuHighlight,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuPopup,
  menuPressed,
  Tip,
  toggleLook,
  toggleSizes,
} from "../../../components/gallery-ui/index";
import { Glyph } from "../sessions/controls";
import { sharedMessageText } from "../../../shared/replay-message";
import { splitQuote, withoutAppNotes } from "../../../shared/prompt-text";
import { messageActions } from "../../../inject/actions";
import type { DshStore } from "../../../shared/app-store";
import type { MessageFeedback, RpcParams, RpcResult, TranscriptItem } from "../../../shared/domain-types";

export interface MessageProps {
  item: () => TranscriptItem;
  store: DshStore;
  compact: boolean;
  copyOnly?: boolean;
}

function Action(props: { icon: IconName; label: string; run: () => void }) {
  return (
    <MenuItem onSelect={props.run} {...menuItemLook()}>
      <Icon name={props.icon} {...menuItemGlyph()} />
      <Text style={menuItemLabel()}>{props.label}</Text>
    </MenuItem>
  );
}

export function elapsed(ms: number, zh: boolean) {
  const minutes = Math.floor(ms / 60000);
  const seconds = (ms % 60000) / 1000;
  const fraction = ms < 10000 ? 1 : 0;
  if (!minutes) return `${seconds.toFixed(fraction)}${zh ? " 秒" : "s"}`;
  return zh ? `${minutes} 分 ${Math.floor(seconds)} 秒` : `${minutes}m ${Math.floor(seconds)}s`;
}

const iconSize = toggleSizes.small.icon;

export function messageActionButton(): ViewStyle & { height: number } {
  const actionSize = ChatLayout() === "desktop" ? "small" : "regular";
  const actionLook = toggleLook({ size: actionSize });
  const size = toggleSizes[actionSize].side;
  return { ...actionLook.style, width: size, height: size };
}

export function MessageActions(props: MessageProps & { visible?: boolean }) {
  const { item, store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const user = () => item().role === "user";
  const button = messageActionButton;
  const actions = props.copyOnly ? undefined : messageActions(store, item, button);
  const open = signal(false);
  const copied = signal("");
  let timer: number | undefined;
  cleanup(() => clearTimeout(timer));
  const copy = async () => {
    const message = item();
    const result = await Clipboard.writeText(user() ? withoutAppNotes(message.text) : message.text);
    if (result === "failed") {
      store.showNotice(zh() ? "复制失败" : "Copy failed", zh() ? "无法写入剪贴板" : "Could not write to the clipboard", "error");
    } else if (result === "written" && item().id === message.id) {
      copied.set(message.id);
      clearTimeout(timer);
      timer = setTimeout(() => copied.set(""), 1500);
    }
  };
  const fork = () => {
    const sessionId = store.transcript().sessionId;
    store.branchSession(sessionId, item().seq);
  };
  const loaded = signal<{ sessionId: string; messageId: string; value: MessageFeedback | null } | null>(null);
  let selection = 0;
  const onMenuOpen = async (next: boolean) => {
    const revision = ++selection;
    open.set(next);
    if (!next) return;
    loaded.set(null);
    const { sessionId, backend } = store.transcript();
    const { feedbackMessageId: messageId, role, streaming } = item();
    if (!sessionId || backend !== "dsh" || role !== "assistant" || streaming || !messageId) return;
    const reply = await store.sessionCall<RpcResult<"sessions/feedback">>("sessions/feedback", {
      sessionId,
      messageId,
      op: "ensure",
    });
    if (revision !== selection || messageId !== item().feedbackMessageId) return;
    if (reply?.ok) loaded.set({ sessionId, messageId, value: reply.value });
  };
  const feedback = async (rating: MessageFeedback["rating"]) => {
    const current = loaded();
    if (!current || current.messageId !== item().feedbackMessageId || current.sessionId !== store.transcript().sessionId) return;
    const { sessionId, messageId, value } = current;
    const args: RpcParams<"sessions/feedback"> =
      value?.rating === rating
        ? { sessionId, messageId, op: "delete", ifVersion: value.version }
        : { sessionId, messageId, op: "put", rating, ifVersion: value?.version ?? null };
    const reply = await store.sessionCommand<RpcResult<"sessions/feedback">>(
      "sessions/feedback",
      args,
    );
    if (!reply) return;
    if (!reply.ok) {
      store.showNotice("DSH", zh() ? "评价已在别处更改，已刷新，请重新选择。" : "Feedback changed elsewhere. Review the updated rating and try again.", "warning");
    } else if (reply.value) {
      store.showNotice("DSH", zh() ? "已提交评价" : "Feedback saved", "success");
    } else {
      store.showNotice("DSH", zh() ? "已撤回评价" : "Feedback removed", "success");
    }
  };
  const share = async () => {
    const { sessionId } = store.transcript();
    if (!sessionId) return;
    const message = item();
    const replay = await store.sessionCall<RpcResult<"share/exportReplay">>("share/exportReplay", {
      sessionId,
    });
    if (!replay || item().id !== message.id) return;
    const text = sharedMessageText(replay.transcript, sessionId, item());
    if (text === null) {
      store.showNotice("DSH", zh() ? "没有可分享的消息" : "No message available to share", "warning");
      return;
    }
    store.sharePayload.set(text);
    store.overlay.set("share");
  };
  const quote = () => store.quotedText.set(user() ? splitQuote(item().text).body : item().text);
  const copyLabel = () => copied() === item().id ? (zh() ? "已复制" : "Copied") : (zh() ? "复制" : "Copy");
  const shareLabel = () => zh() ? "分享回复" : "Share reply";
  const moreLabel = () => zh() ? "更多操作" : "More actions";
  const stamp = () => {
    const time = new Date(item().timestamp);
    return `${time.getHours().toString().padStart(2, "0")}:${time.getMinutes().toString().padStart(2, "0")}`;
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        marginLeft: user() ? 0 : (iconSize - button().height) / 2,
        pointerEvents: props.visible === false && !open() && !actions?.active() ? "none" : "auto",
        opacity: props.visible === false && !open() && !actions?.active() ? 0 : 1,
      }}
      focusWithinStyle={{ opacity: 1 }}
    >
      <Slot name="conversation.chat.selection-actions" store={store} owner={{ item: item() }} />
      <Slot
        name="conversation.chat.text-interaction"
        store={store}
        entryKey={item().role}
        owner={{ item: item() }}
      />
      <If when={user() && item().timestamp > 0}>
        <Text style={{ userSelect: "none", fontSize: 12, color: colors.muted, marginRight: 6 }}>
          {stamp()}
        </Text>
      </If>
      <BaseButton
        accessibilityLabel={copyLabel()}
        tooltip={<Tip label={copyLabel()} />}
        onPress={copy}
        hoverStyle={menuHighlight()}
        activeStyle={menuPressed()}
        style={button()}
        focusVisibleStyle={focusRing()}
      >
        <Icon
          name={copied() === item().id ? "check" : "copy"}
          size={iconSize}
          tint={colors.muted}
        />
      </BaseButton>
      <If when={!props.copyOnly}>
        <If when={!user()}>
          <BaseButton
            accessibilityLabel={shareLabel()}
            tooltip={<Tip label={shareLabel()} />}
            onPress={share}
            hoverStyle={menuHighlight()}
            activeStyle={menuPressed()}
            style={button()}
            focusVisibleStyle={focusRing()}
          >
            <Icon name="share" size={iconSize} tint={colors.muted} />
          </BaseButton>
        </If>
        {actions?.render()}
        <Menu
          align={user() ? "end" : "start"}
          offset={4}
          margin={8}
          {...menuPopup()}
          onOpenChange={(e) => onMenuOpen(e.open)}
          trigger={
            <View
              accessibilityLabel={moreLabel()}
              tooltip={<Tip label={moreLabel()} />}
              style={button()}
              hoverStyle={menuHighlight()}
              activeStyle={menuPressed()}
              focusVisibleStyle={focusRing()}
            >
              <Glyph name="ellipsis" size={iconSize} tint={colors.muted} />
            </View>
          }
        >
        <Action icon="copy" label={copyLabel()} run={copy} />
        {actions?.menu(Action)}
        <Action icon="chat" label={zh() ? "引用" : "Quote"} run={quote} />
        <If when={!user()}>
          <Action icon="share" label={shareLabel()} run={share} />
        </If>
        <If when={!!loaded() && loaded()?.messageId === item().feedbackMessageId && loaded()?.sessionId === store.transcript().sessionId}>
          <Action icon="heart" label={loaded()?.value?.rating === "positive" ? (zh() ? "取消有帮助" : "Undo helpful") : (zh() ? "有帮助" : "Helpful")} run={() => feedback("positive")} />
          <Action icon="flag" label={loaded()?.value?.rating === "negative" ? (zh() ? "取消没帮助" : "Undo not helpful") : (zh() ? "没帮助" : "Not helpful")} run={() => feedback("negative")} />
        </If>
        <If when={!user() && item().forkAtSeq != null && !!store.transcript().sessionId && !store.transcript().running}>
          <Action icon="merge" label={zh() ? "从这里分叉" : "Branch from here"} run={fork} />
        </If>
      </Menu>
      </If>
      <If when={!user() && !props.copyOnly && (store.settings().transcriptView !== "compact" || store.verboseTranscript())}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
          <If when={store.settings().turnUsageRow && item().outputTokens > 0}>
            <Text class="text-xs tabular-nums text-muted-foreground">{item().inputTokens}</Text>
            <Icon name="arrow-right" size={12} tint={colors.muted} />
            <Text class="text-xs tabular-nums text-muted-foreground">{`${item().outputTokens} tok${item().durationMs > 0 ? " ·" : ""}`}</Text>
          </If>
          <Text style={{ userSelect: "none", fontVariant: ["tabular-nums"], color: colors.muted, fontSize: 12, numberOfLines: 1 }}>
            {item().durationMs > 0 ? `${zh() ? "用时 " : ""}${elapsed(item().durationMs, zh())}` : ""}
          </Text>
        </View>
      </If>
    </View>
  );
}
