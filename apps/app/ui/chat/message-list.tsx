import { cleanup, computed, List, type ListRef, signal, Text, View, type JSX } from "nsh";
import { Button, colors, Icon, RoundButton, Spinner } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import type { MobileConnection } from "../../utils/mobile-connection";
import { createChatRowsCache, type ChatRow } from "./chat-rows";
import { MessageEmpty } from "./message-empty";
import { ChatMessage } from "./message-row";

interface MessageListProps {
  store: DshStore;
  compact: boolean;
  mobileConnection?: MobileConnection;
  onOpenDevices?: () => void;
  bindReveal?: (reveal?: (sessionId: string, seq: number) => boolean) => void;
  empty?: JSX.Element;
  renderRowExtra?: (row: () => ChatRow) => JSX.Element;
  extraSelectionActions?: (getText: () => string) => { label: string; onSelect: () => void }[];
}

export const column = { width: "100%", maxWidth: 820, alignSelf: "center" } as const;

function SessionStatus(props: MessageListProps) {
  const { store } = props;
  const state = store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const waiting = () => {
    const t = state();
    const last = t.items[t.items.length - 1];
    return t.running && !t.approvals.length && !t.questions.length && !t.turnError &&
      !(last?.streaming && (last.text || last.reasoning || last.tools.length));
  };
  return (
    <View style={{ ...column, paddingHorizontal: props.compact ? 12 : 16, gap: 12 }}>
      <If when={store.syncError()}>
        <View accessibilityLiveRegion="polite" style={{ gap: 8, alignItems: "flex-start" }}>
          <Text style={{ color: colors.muted, userSelect: "text", fontSize: 14 }}>{store.syncError()}</Text>
          <Button size="small" variant="secondary" label={zh() ? "重试同步" : "Retry sync"} onPress={() => store.refreshActiveTranscript()} />
        </View>
      </If>
      <If when={!store.syncError() && (store.syncing() || waiting())}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 36, gap: 8 }} accessibilityLiveRegion="polite">
          <Spinner size={14} tint={colors.muted} />
          <Text style={{ flex: 1, fontSize: 14, color: colors.muted }}>
            {store.syncing() ? (zh() ? "正在同步对话…" : "Syncing conversation…")
              : state().workingActivity === "Thinking" || state().workingActivity === "Reasoning"
              ? (zh() ? "思考中…" : "Thinking…") : state().workingActivity || (zh() ? "处理中…" : "Working…")}
          </Text>
        </View>
      </If>
      <If when={state().turnError}>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 8 }}>
          <Icon name="diagnostics" size={17} tint={colors.text} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>{zh() ? "响应已中断" : "Response interrupted"}</Text>
            <Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, color: colors.muted }}>{state().turnError}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

function SessionMessages(props: MessageListProps) {
  const { store } = props;
  const project = createChatRowsCache();
  const rows = computed(() => {
    const { transcriptView, collapseTiming, foldedReplies } = store.settings();
    return project(store.transcript(), { transcriptView: store.verboseTranscript() ? "verbose" : transcriptView,
      collapseTiming, foldedReplies });
  });
  const following = signal(true);
  let list: ListRef | undefined;
  props.bindReveal?.((sessionId, seq) => {
    if (!list || store.transcript().sessionId !== sessionId) return false;
    const index = rows().findIndex(row => row.kind === "user" && row.item.seq === seq);
    if (index < 0) return false;
    list.scrollToIndex({ index, viewPosition: 0, animated: true });
    return true;
  });
  cleanup(() => props.bindReveal?.());
  let selection = "";
  const zh = () => store.settings().lang === "zh-CN";
  return (
    <View style={{ flex: 1 }}>
      <View selectable style={{ flex: 1 }}
        onSelectionChange={e => { selection = e.text; }}
        selectionMenu={[
          { label: zh() ? "引用" : "Quote", onSelect: () => { if (selection) store.quotedText.set(selection); } },
          ...(props.extraSelectionActions ? props.extraSelectionActions(() => selection) : []),
        ]}
      >
        <List
          ref={list}
          testID="app-message-list"
          each={rows()}
          keyExtractor={row => row.key}
          estimatedItemSize={140}
          alignment="bottom"
          initialScrollAtEnd
          style={{ flex: 1 }}
          contentStyle={{ paddingTop: 12, paddingBottom: 16 }}
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
          scrollEventThrottle={100}
          keyboardDismissMode="interactive"
          onScroll={e => following.set(e.offset.y + e.size.height >= e.contentSize.height - 40)}
        >
          {row => (
            <View style={{ ...column, paddingHorizontal: props.compact ? 12 : 16,
              paddingVertical: row().kind === "user" ? (props.compact ? 9 : 13) : 4 }}>
              <ChatMessage row={row} store={store} compact={props.compact} />
              {props.renderRowExtra ? props.renderRowExtra(row) : null}
            </View>
          )}
        </List>
      </View>
      <If when={!following()}>
        <View testID="app-jump-latest" style={{ position: "absolute", bottom: 10, alignSelf: "center" }}>
          <RoundButton icon="arrow-down" size={38} label={zh() ? "跳到最新消息" : "Jump to latest message"} variant="secondary"
            onPress={() => list?.scrollToEnd({ animated: true })} />
        </View>
      </If>
      <SessionStatus store={store} compact={props.compact} />
    </View>
  );
}

export function MessageList(props: MessageListProps) {
  const state = props.store.transcript;
  const empty = () => !state().items.length && !state().approvals.length && !state().questions.length && !state().queue.length &&
    !state().running && !state().turnError && !props.store.syncing() && !props.store.syncError();
  return (
    <View class="flex-1">
      <If when={empty()} else={
        // A fresh native scroll anchor and selection for each conversation.
        <Each of={[state().sessionId]} key={id => id}>
          {() => (
            <SessionMessages
              store={props.store}
              compact={props.compact}
              bindReveal={props.bindReveal}
              renderRowExtra={props.renderRowExtra}
              extraSelectionActions={props.extraSelectionActions}
            />
          )}
        </Each>
      }>
        {props.empty ?? <MessageEmpty store={props.store} compact={props.compact} mobileConnection={props.mobileConnection} onOpenDevices={props.onOpenDevices} />}
      </If>
    </View>
  );
}
