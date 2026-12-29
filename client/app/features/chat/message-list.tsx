import {
  cleanup,
  computed,
  effect,
  List,
  type ListRef,
  signal,
  Text,
  untracked,
  View,
  type JSX,
} from "nsh";
import { Toolbar } from "nsh/base";
import {
  alpha,
  Button,
  colors,
  Icon,
  isDark,
  RoundButton,
  Spinner,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { MobileConnection } from "../../utils/mobile-connection";
import { Tool } from "../sessions/controls";
import { searchTarget } from "../sessions/search-target";
import { createChatRowsCache, type ChatRow } from "./chat-rows";
import { findMessages, revealMessage, type MessageMatches } from "./message-search";
import { MessageEmpty } from "./message-empty";
import { ChatMessage } from "./message-row";

// An independently owned conversation can supply ready-to-render rows without
// substituting a partial store or reading the active session and its queue.
export interface MessageSource {
  sessionId: () => string;
  rows: () => Extract<ChatRow, { kind: "user" | "assistant" | "notice" }>[];
  loading: () => boolean;
  error: () => string;
  retry: () => void;
  waiting: () => boolean;
  /** Own the entire row, or return undefined for the standard layout. Read row() for live updates. */
  renderRow?: (row: () => ChatRow) => JSX.Element | undefined;
  speaker?: (row: ChatRow) => { name?: string; badge?: string; time?: string; avatar?: () => JSX.Element } | undefined;
  renderNotice?: (key: string) => JSX.Element | undefined;
  reveal?: () => { key: string } | undefined;
  alignment?: "top" | "bottom";
  /** Return a loader only while this transcript can accept another page. */
  underfill?: () => (() => void) | undefined;
}

export interface MessageListProps {
  source?: MessageSource;
  store: DshStore;
  compact: boolean;
  mobileConnection?: MobileConnection;
  bindReveal?: (reveal?: (sessionId: string, seq: number) => boolean) => void;
  empty?: JSX.Element;
  /** Reserve space inside the scrollable content for a floating header. */
  headerHeight?: number;
  listHeader?: () => JSX.Element;
  renderRowExtra?: (row: () => ChatRow) => JSX.Element;
  extraSelectionActions?: (getText: () => string) => { label: string; onSelect: () => void }[];
}

export const column = { width: "100%", maxWidth: 820, alignSelf: "center" } as const;

// Match ChatMarkdown's inline code ink. Tint behind the original content so
// rich text, copy ranges and the virtual list's measured heights stay intact.
const searchInk = () => (isDark() ? "#d8c8ef" : "#704a91");

function SessionStatus(props: MessageListProps) {
  const { store } = props;
  const { source } = props;
  const state = store.conversation;
  const error = source ? source.error : store.syncError;
  const syncing = source ? source.loading : () => store.syncing() && !store.hasTranscript();
  const interruption = () => source ? "" : state().turnError;
  const zh = () => store.settings().lang === "zh-CN";
  const waiting = () => {
    if (source) return source.waiting();
    const t = state();
    const last = t.items[t.items.length - 1];
    return t.running && !t.approvals.length && !t.questions.length && !t.turnError &&
      !(last?.streaming && (last.text || last.reasoning || last.tools.length));
  };
  return (
    <View style={{ ...column, paddingHorizontal: props.compact ? 12 : 16, gap: 12 }}>
      <If when={error()}>
        <View accessibilityLiveRegion="polite" style={{ gap: 8, alignItems: "flex-start" }}>
          <Text style={{ color: colors.muted, userSelect: "text", fontSize: 14 }}>{error()}</Text>
          <Button size="small" variant="secondary" label={zh() ? "重试同步" : "Retry sync"} onPress={() => source ? source.retry() : store.refreshActiveTranscript()} />
        </View>
      </If>
      <If when={!error() && (syncing() || waiting())}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 36, gap: 8 }} accessibilityLiveRegion="polite">
          <Spinner size={14} tint={colors.muted} />
          <Text style={{ flex: 1, fontSize: 14, color: colors.muted }}>
            {syncing() ? (zh() ? "正在同步对话…" : "Syncing conversation…")
              : source ? (zh() ? "处理中…" : "Working…")
              : state().workingActivity === "Thinking" || state().workingActivity === "Reasoning"
              ? (zh() ? "思考中…" : "Thinking…") : state().workingActivity || (zh() ? "处理中…" : "Working…")}
          </Text>
        </View>
      </If>
      <If when={interruption()}>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 8 }}>
          <Icon name="diagnostics" size={17} tint={colors.text} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>{zh() ? "响应已中断" : "Response interrupted"}</Text>
            <Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, color: colors.muted }}>{interruption()}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

function Speaker(props: { row: () => ChatRow; speaker: NonNullable<MessageSource["speaker"]> }) {
  const info = computed(() => props.speaker(props.row()));
  return (
    <If when={!!info()}>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12, marginBottom: 4, gap: 6 }}>
        <If when={!!info()?.avatar}><View style={{ marginRight: 2 }}>{info()?.avatar?.()}</View></If>
        <If when={!!info()?.name}>
          <Text style={{ flexShrink: 1, numberOfLines: 1, color: colors.text, fontSize: 13, lineHeight: 22, fontWeight: "600" }}>{info()?.name}</Text>
        </If>
        <If when={!!info()?.badge}><Text style={{ fontSize: 11, color: colors.muted }}>{info()?.badge}</Text></If>
        <If when={!!info()?.time}><Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16 }}>{info()?.time}</Text></If>
      </View>
    </If>
  );
}

function SessionMessages(props: MessageListProps) {
  const { store } = props;
  const project = createChatRowsCache();
  const { source } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const projected = computed(() => {
    if (source) return source.rows();
    const { transcriptView, collapseTiming, foldedReplies } = store.settings();
    return project(store.conversation(), {
      transcriptView: store.verboseTranscript() ? "verbose" : transcriptView,
      collapseTiming,
      foldedReplies,
    });
  });
  const matches = signal<(MessageMatches & { query: string }) | undefined>(undefined);
  const multiple = () => (matches()?.keys.length ?? 0) > 1;
  const jump = (delta: number) =>
    matches.update(
      (m) =>
        m && {
          ...m,
          index: (m.index + delta + m.keys.length) % m.keys.length,
        },
    );
  const selected = computed(() => {
    const m = matches();
    return m && { key: m.keys[m.index] };
  });
  if (!source) {
    const pending = searchTarget(store);
    const sessionId = untracked(store.conversation).sessionId;
    effect(() => {
      const target = pending();
      if (
        !target ||
        target.sessionId !== sessionId ||
        store.activeSessionId() !== sessionId ||
        store.syncing() ||
        store.syncError()
      )
        return;
      // Consume the request after the active snapshot and the list are mounted.
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled || pending() !== target) return;
        const result = target.hit && findMessages(projected(), target.query, target.hit);
        matches.set(result && { ...result, query: target.query });
        pending.set(undefined);
        if (target.hit && !result) {
          store.showNotice(
            zh() ? "搜索对话" : "Search chats",
            zh()
              ? "找不到这条消息，请重新搜索。"
              : "This message is unavailable. Try searching again.",
            "warning",
          );
        }
      });
      return () => {
        cancelled = true;
      };
    });
  }
  const rows = computed(() => revealMessage(projected(), selected()?.key));
  const following = signal(true);
  // NSH core-list-anchor: opting into start paging keeps the first visible
  // row anchored even at offset 0. The header owns manual requests; reaching
  // the start alone must never race a search, retry, or viewport fill.
  const anchorPrepends = source?.underfill ? () => {} : undefined;
  const viewport = signal(0), content = signal<number | undefined>(undefined);
  if (source?.underfill) {
    effect(() => {
      const load = source.underfill?.();
      if (!load || viewport() <= (props.headerHeight ?? 0)) return;
      const height = content();
      if (height === undefined || height > viewport() + 1) return;
      // Wait for the native list to measure a prepend before checking again.
      // A new page can also project to zero rows, with no size event at all.
      const frame = requestAnimationFrame(() => load());
      return () => cancelAnimationFrame(frame);
    });
  }
  let list: ListRef | undefined;
  props.bindReveal?.((sessionId, seq) => {
    if (!list || (source ? source.sessionId() : store.transcript().sessionId) !== sessionId) return false;
    const index = rows().findIndex(row => row.kind === "user" && row.item.seq === seq);
    if (index < 0) return false;
    list.scrollToIndex({ index, viewPosition: 0, viewOffset: props.headerHeight, animated: true });
    return true;
  });
  cleanup(() => props.bindReveal?.());
  const highlight = signal("");
  // A single result has a timed highlight. Multiple results stay active
  // until the search toolbar closes, including while moving between hits.
  const searchActive = () => multiple() || selected()?.key === highlight();
  const reveal = source ? source.reveal : selected;
  if (reveal) {
    let shown: { key: string } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    cleanup(() => clearTimeout(timer));
    effect(() => {
      const target = reveal();
      if (!target && !source) {
        clearTimeout(timer);
        return;
      }
      if (!target || shown === target) return;
      const index = rows().findIndex(row => row.key === target.key);
      if (index < 0) return;
      const frame = requestAnimationFrame(() => {
        if (!list) return;
        list.scrollToIndex({ index, viewPosition: 0.5, viewOffset: (props.headerHeight ?? 0) / 2, animated: false });
        shown = target;
        highlight.set(target.key);
        clearTimeout(timer);
        if (!multiple()) timer = setTimeout(() => highlight.set(""), source ? 1800 : 3000);
      });
      return () => cancelAnimationFrame(frame);
    });
  }
  const renderRow = (row: () => ChatRow) => {
    const custom = source?.renderRow?.(row);
    // Reading row() in the JSX fallback would remount ChatMessage on every
    // snapshot, resetting its streaming clock, selection and disclosure state.
    const notice = computed(() =>
      source?.renderNotice && row().kind === "notice" ? row().key : undefined,
    );
    return (
      <View style={custom === undefined ? { ...column, paddingHorizontal: props.compact ? 12 : 16,
        paddingVertical: row().kind === "user" ? (props.compact ? 9 : 13) : 4 } : undefined}>
        <If when={highlight() === row().key && (!!source || selected()?.key === row().key)}>
          <View
            testID={`app-highlight-${row().key}`}
            style={{
              position: "absolute",
              pointerEvents: "none",
              ...(source
                ? {
                    left: 2,
                    right: 2,
                    top: 0,
                    bottom: 0,
                    borderRadius: 8,
                    borderWidth: 2,
                    borderColor: colors.accent,
                  }
                : {
                    left: props.compact ? 6 : 8,
                    right: props.compact ? 6 : 8,
                    top: row().kind === "user" ? 4 : -4,
                    // Leave the user bubble's hover actions outside the tint.
                    bottom: row().kind === "user" ? (props.compact ? 46 : 42) : -4,
                    borderRadius: 10,
                    backgroundColor: alpha(searchInk(), isDark() ? 0.15 : 0.11),
                  }),
            }}
          />
        </If>
        {custom !== undefined ? (
          custom
        ) : (
          <>
            {source?.speaker ? <Speaker row={row} speaker={source.speaker} /> : null}
            {(notice() !== undefined ? source?.renderNotice?.(notice()!) : undefined) ?? (
              <ChatMessage row={row} store={store} compact={props.compact} copyOnly={!!source} />
            )}
            {props.renderRowExtra ? props.renderRowExtra(row) : null}
          </>
        )}
      </View>
    );
  };
  let selection = "";
  return (
    <View style={{ flex: 1 }}>
      <If when={multiple()}>
        <Toolbar
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: props.compact ? 12 : 16,
            paddingVertical: 4,
            gap: 6,
            borderBottomWidth: 0.5,
            borderBottomColor: colors.line,
          }}
        >
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 14,
              fontWeight: "500",
              color: searchInk(),
              numberOfLines: 1,
            }}
          >
            {matches()?.query}
          </Text>
          <Text
            accessibilityLiveRegion="polite"
            style={{
              fontSize: 13,
              color: colors.muted,
              fontVariant: ["tabular-nums"],
              textAlign: "right",
              minWidth: 16 + 18 * String(matches()?.keys.length ?? 0).length,
            }}
          >
            {`${(matches()?.index ?? 0) + 1} / ${matches()?.keys.length}`}
          </Text>
          <Tool
            testID="message-search-prev"
            name="chevron-up"
            label={zh() ? "上一条匹配的消息" : "Previous matching message"}
            onPress={() => jump(-1)}
          />
          <Tool
            testID="message-search-next"
            name="chevron-down"
            label={zh() ? "下一条匹配的消息" : "Next matching message"}
            onPress={() => jump(1)}
          />
          <Tool
            testID="message-search-close"
            name="close"
            label={zh() ? "关闭查找" : "Close find"}
            onPress={() => matches.set(undefined)}
          />
        </Toolbar>
      </If>
      <View selectable style={{ flex: 1 }}
        onSelectionChange={e => { selection = e.text; }}
        selectionMenu={source ? [] : [
          { label: zh() ? "引用" : "Quote", onSelect: () => { if (selection) store.quotedText.set(selection); } },
          ...(props.extraSelectionActions ? props.extraSelectionActions(() => selection) : []),
        ]}
      >
        <List
          ref={(node) => {
            list = node;
          }}
          testID="app-message-list"
          each={rows()}
          keyExtractor={row => row.key}
          estimatedItemSize={140}
          alignment={source?.alignment ?? "bottom"}
          onLayout={source?.underfill ? e => viewport.set(e.bounds.size.height) : undefined}
          onContentSizeChange={source?.underfill ? e => content.set(e.size.height) : undefined}
          onLoadMoreAtStart={anchorPrepends}
          initialScrollAtEnd
          style={{ flex: 1 }}
          header={props.listHeader}
          contentStyle={{ paddingTop: props.headerHeight ?? 12, paddingBottom: 16 }}
          fadingEdgeLength={{ start: props.headerHeight ?? 12, end: 12 }}
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
          scrollEventThrottle={100}
          keyboardDismissMode="interactive"
          onScroll={e => following.set(e.offset.y + e.size.height >= e.contentSize.height - 40)}
        >
          {/* Re-evaluate the override when a cell is recycled, not on each streaming update. */}
          {row => source?.renderRow
            ? <Each of={[row()]} key={r => `${r.kind}:${r.key}`}>{item => renderRow(item)}</Each>
            : renderRow(row)}
        </List>
      </View>
      <If when={!following() && !searchActive()}>
        <View testID="app-jump-latest" style={{ position: "absolute", bottom: 10, alignSelf: "center" }}>
          <RoundButton icon="arrow-down" size={38} label={zh() ? "跳到最新消息" : "Jump to latest message"} variant="secondary"
            onPress={() => list?.scrollToEnd({ animated: true })} />
        </View>
      </If>
      <SessionStatus store={store} compact={props.compact} source={source} />
    </View>
  );
}

export function MessageList(props: MessageListProps) {
  const state = props.store.conversation;
  const { source } = props;
  const pending = source ? undefined : searchTarget(props.store);
  const empty = () =>
    source
      ? !source.rows().length && !source.loading() && !source.error() && !source.waiting()
      : !pending?.() &&
        !state().items.length &&
        !state().approvals.length &&
        !state().questions.length &&
        !state().queue.length &&
        !state().running &&
        !state().turnError &&
        !props.store.syncing() &&
        !props.store.syncError();
  return (
    <View class="flex-1">
      <If when={empty() && !props.listHeader} else={
        // A fresh native scroll anchor and selection for each conversation.
        <Each of={[source ? source.sessionId() : state().sessionId]} key={id => id}>
          {() => (
            <SessionMessages
              store={props.store}
              compact={props.compact}
              source={source}
              bindReveal={props.bindReveal}
              headerHeight={props.headerHeight}
              listHeader={props.listHeader}
              renderRowExtra={props.renderRowExtra}
              extraSelectionActions={props.extraSelectionActions}
            />
          )}
        </Each>
      }>
        {props.empty ?? (source ? null : <MessageEmpty store={props.store} compact={props.compact} mobileConnection={props.mobileConnection} />)}
      </If>
    </View>
  );
}
