import { cleanup, computed, effect, List, type ListRef, signal, Text, View, type JSX } from "nsh";
import { Button, colors, Icon, RoundButton, Spinner } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { general } from "../../config/general";
import type { MobileConnection } from "../../utils/mobile-connection";
import { createChatRowsCache, type ChatRow } from "./chat-rows";
import { MessageEmpty } from "./message-empty";
import { ChatMessage } from "./message-row";
import { ChatLoading } from "./chat-loading";
import { createTranscriptFind, FindBar, type FindRequest } from "./transcript-find";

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
  speaker?: (
    row: ChatRow,
  ) => { name?: string; badge?: string; time?: string; avatar?: () => JSX.Element } | undefined;
  renderNotice?: (key: string) => JSX.Element | undefined;
  reveal?: () => { key: string } | undefined;
  alignment?: "top" | "bottom";
  /** Return a loader only while this transcript can accept another page. */
  underfill?: () => (() => void) | undefined;
}

export interface MessageListProps {
  find?: FindRequest | null;
  closeFind?: () => void;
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

export const column = {
  width: "100%",
  get maxWidth() {
    return general().contentWidth;
  },
  alignSelf: "center",
} as const;

function SessionStatus(props: MessageListProps) {
  const { store } = props;
  const { source } = props;
  const state = store.conversation;
  const error = source ? source.error : store.syncError;
  const syncing = source ? source.loading : () => store.syncing() && !store.hasTranscript();
  const interruption = () => (source ? "" : state().turnError);
  const zh = () => store.settings().lang === "zh-CN";
  return (
    <View style={{ ...column, paddingHorizontal: props.compact ? 12 : 16, gap: 12 }}>
      <If when={error()}>
        <View accessibilityLiveRegion="polite" style={{ gap: 8, alignItems: "flex-start" }}>
          <Text style={{ color: colors.muted, userSelect: "text", fontSize: 14 }}>{error()}</Text>
          <Button
            size="small"
            variant="secondary"
            label={zh() ? "重试同步" : "Retry sync"}
            onPress={() => (source ? source.retry() : store.refreshActiveTranscript())}
          />
        </View>
      </If>
      <If when={!error() && syncing()}>
        <View
          style={{ flexDirection: "row", alignItems: "center", minHeight: 36, gap: 8 }}
          accessibilityLiveRegion="polite"
        >
          <Spinner size={14} tint={colors.muted} />
          <Text style={{ flex: 1, fontSize: 14, color: colors.muted }}>
            {zh() ? "正在同步对话…" : "Syncing conversation…"}
          </Text>
        </View>
      </If>
      <If when={interruption()}>
        <View
          accessibilityLiveRegion="polite"
          style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 8 }}
        >
          <Icon name="diagnostics" size={17} tint={colors.text} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
              {zh() ? "响应已中断" : "Response interrupted"}
            </Text>
            <Text style={{ userSelect: "text", fontSize: 14, lineHeight: 21, color: colors.muted }}>
              {interruption()}
            </Text>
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
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          marginTop: 12,
          marginBottom: 4,
          gap: 6,
        }}
      >
        <If when={!!info()?.avatar}>
          <View style={{ marginRight: 2 }}>{info()?.avatar?.()}</View>
        </If>
        <If when={!!info()?.name}>
          <Text
            style={{
              flexShrink: 1,
              numberOfLines: 1,
              color: colors.text,
              fontSize: 13,
              lineHeight: 22,
              fontWeight: "600",
            }}
          >
            {info()?.name}
          </Text>
        </If>
        <If when={!!info()?.badge}>
          <Text style={{ fontSize: 11, color: colors.muted }}>{info()?.badge}</Text>
        </If>
        <If when={!!info()?.time}>
          <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16 }}>{info()?.time}</Text>
        </If>
      </View>
    </If>
  );
}

function SessionMessages(props: MessageListProps) {
  const { store } = props;
  const project = createChatRowsCache();
  const { source } = props;
  const rows = computed(() => {
    if (source) return source.rows();
    const { transcriptView, collapseTiming, foldedReplies } = store.settings();
    return project(store.conversation(), {
      transcriptView: store.verboseTranscript() ? "verbose" : transcriptView,
      collapseTiming,
      foldedReplies,
    });
  });
  const following = signal(true);
  const width = signal(0);
  // NSH core-list-anchor: opting into start paging keeps the first visible
  // row anchored even at offset 0. The header owns manual requests; reaching
  // the start alone must never race a search, retry, or viewport fill.
  const anchorPrepends = source?.underfill ? () => {} : undefined;
  const viewport = signal(0),
    content = signal<number | undefined>(undefined);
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
  const find = createTranscriptFind(
    () => props.find,
    rows,
    (index, fraction) => {
      list?.scrollToIndex({
        index,
        viewPosition: fraction,
        viewOffset: 84 * (1 - fraction),
        animated: false,
      });
    },
  );
  props.bindReveal?.((sessionId, seq) => {
    if (!list || (source ? source.sessionId() : store.transcript().sessionId) !== sessionId)
      return false;
    const index = rows().findIndex((row) => row.kind === "user" && row.item.seq === seq);
    if (index < 0) return false;
    list.scrollToIndex({ index, viewPosition: 0, viewOffset: props.headerHeight, animated: true });
    return true;
  });
  cleanup(() => props.bindReveal?.());
  const highlight = signal("");
  if (source?.reveal) {
    let shown: { key: string } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    cleanup(() => clearTimeout(timer));
    effect(() => {
      const target = source.reveal?.();
      if (!target || shown === target) return;
      const index = rows().findIndex((row) => row.key === target.key);
      if (index < 0) return;
      const frame = requestAnimationFrame(() => {
        if (!list) return;
        list.scrollToIndex({
          index,
          viewPosition: 0.5,
          viewOffset: (props.headerHeight ?? 0) / 2,
          animated: false,
        });
        shown = target;
        highlight.set(target.key);
        clearTimeout(timer);
        timer = setTimeout(() => highlight.set(""), 1800);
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
      <View
        style={
          custom === undefined
            ? {
                ...column,
                paddingHorizontal: props.compact ? 12 : 16,
                paddingVertical:
                  row().kind === "user" || row().kind === "pending" ? (props.compact ? 9 : 13) : 4,
              }
            : undefined
        }
      >
        <If when={!!source?.reveal && highlight() === row().key}>
          <View
            style={{
              position: "absolute",
              left: 2,
              right: 2,
              top: 0,
              bottom: 0,
              pointerEvents: "none",
              borderRadius: 8,
              borderWidth: 2,
              borderColor: colors.accent,
            }}
          />
        </If>
        {custom !== undefined ? (
          custom
        ) : (
          <>
            {source?.speaker ? <Speaker row={row} speaker={source.speaker} /> : null}
            {(notice() !== undefined ? source?.renderNotice?.(notice()!) : undefined) ?? (
              <ChatMessage
                row={row}
                store={store}
                compact={props.compact}
                copyOnly={!!source}
                match={find.mark(row().key)}
              />
            )}
            {props.renderRowExtra ? props.renderRowExtra(row) : null}
          </>
        )}
      </View>
    );
  };
  let selection = "";
  const zh = () => store.settings().lang === "zh-CN";
  // ZCode 82a618d, v4/chatLoadingVisibility.ts, adapted to host turn snapshots.
  // Keep the last turn's indicator in scrollable content even while text arrives.
  const turn = () => (source ? undefined : store.conversation().turns.at(-1));
  const working = computed(() => {
    if (props.mobileConnection?.reconnecting()) return false;
    if (source) return source.waiting() && !source.loading() && !source.error();
    const t = store.conversation();
    if (
      !t.running ||
      t.approvals.length ||
      t.questions.length ||
      t.turnError ||
      store.syncError() ||
      store.reconnectingSession() ||
      (store.syncing() && !store.hasTranscript())
    )
      return false;
    const last = turn();
    if (
      last?.endSeq != null ||
      last?.endReason ||
      /^(compact(ing)?|goalVerifier)$/i.test(t.workingActivity)
    )
      return false;
    // A tool snapshot can arrive before the permission request itself.
    for (let i = t.items.length - 1; i >= 0; --i) {
      const item = t.items[i];
      if (last ? item.turn !== last.turn : item.role === "user") break;
      if (
        item.tools.some(
          (tool) => tool.status === "awaitingApproval" || tool.status === "pendingApproval",
        )
      )
        return false;
    }
    return true;
  });
  return (
    <View style={{ flex: 1 }} onLayout={(e) => width.set(e.bounds.size.width)}>
      <View
        selectable
        style={{ flex: 1 }}
        onSelectionChange={(e) => {
          selection = e.text;
        }}
        selectionMenu={
          source
            ? []
            : [
                {
                  label: zh() ? "引用" : "Quote",
                  onSelect: () => {
                    if (selection) store.quotedText.set(selection);
                  },
                },
                ...(props.extraSelectionActions
                  ? props.extraSelectionActions(() => selection)
                  : []),
              ]
        }
      >
        <List
          ref={(node) => {
            list = node;
          }}
          testID="app-message-list"
          each={rows()}
          keyExtractor={(row) => row.key}
          estimatedItemSize={140}
          alignment={source?.alignment ?? "bottom"}
          onLayout={source?.underfill ? (e) => viewport.set(e.bounds.size.height) : undefined}
          onContentSizeChange={source?.underfill ? (e) => content.set(e.size.height) : undefined}
          onLoadMoreAtStart={anchorPrepends}
          initialScrollAtEnd
          style={{ flex: 1 }}
          header={props.listHeader}
          footer={
            <Each of={working() ? [turn()?.startSeq] : []} key={(seq) => seq ?? "active"}>
              {() => (
                <View
                  style={{
                    ...column,
                    paddingHorizontal: props.compact ? 12 : 16,
                    paddingVertical: 8,
                  }}
                >
                  <ChatLoading zh={zh()} since={turn()?.start} />
                </View>
              )}
            </Each>
          }
          contentStyle={{ paddingTop: props.headerHeight ?? 12, paddingBottom: 16 }}
          fadingEdgeLength={{ start: props.headerHeight ?? 12, end: 12 }}
          maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }}
          scrollEventThrottle={100}
          keyboardDismissMode="interactive"
          onScroll={(e) => following.set(e.offset.y + e.size.height >= e.contentSize.height - 40)}
        >
          {/* Re-evaluate the override when a cell is recycled, not on each streaming update. */}
          {(row) =>
            source?.renderRow ? (
              <Each of={[row()]} key={(r) => `${r.kind}:${r.key}`}>
                {(item) => renderRow(item)}
              </Each>
            ) : (
              renderRow(row)
            )
          }
        </List>
      </View>
      <If when={!following()}>
        <View
          testID="app-jump-latest"
          style={{ position: "absolute", bottom: 10, alignSelf: "center" }}
        >
          <RoundButton
            icon="arrow-down"
            size={38}
            label={zh() ? "跳到最新消息" : "Jump to latest message"}
            variant="secondary"
            onPress={() => list?.scrollToEnd({ animated: true })}
          />
        </View>
      </If>
      <If
        when={!props.mobileConnection?.reconnecting() && (source || !store.reconnectingSession())}
      >
        <SessionStatus store={store} compact={props.compact} source={source} />
      </If>
      <If when={!!props.find}>
        <FindBar find={find} zh={zh()} width={width()} close={() => props.closeFind?.()} />
      </If>
    </View>
  );
}

export function emptyTranscript(store: DshStore) {
  const chat = store.conversation();
  return (
    !chat.items.length &&
    !chat.approvals.length &&
    !chat.questions.length &&
    !chat.queue.length &&
    !chat.running &&
    !chat.turnError &&
    (!store.syncing() || !!store.openingDraft?.()) &&
    !store.syncError()
  );
}

export function MessageList(props: MessageListProps) {
  const state = props.store.conversation;
  const { source } = props;
  const empty = () =>
    source
      ? !source.rows().length && !source.loading() && !source.error() && !source.waiting()
      : emptyTranscript(props.store);
  return (
    <View class="flex-1">
      <If
        when={empty() && !props.listHeader && !props.find}
        else={
          // A fresh native scroll anchor and selection for each conversation.
          <Each of={[source ? source.sessionId() : state().sessionId]} key={(id) => id}>
            {() => (
              <SessionMessages
                mobileConnection={props.mobileConnection}
                find={props.find}
                closeFind={props.closeFind}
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
        }
      >
        {props.empty ??
          (source ? null : (
            <MessageEmpty
              store={props.store}
              compact={props.compact}
              mobileConnection={props.mobileConnection}
            />
          ))}
      </If>
    </View>
  );
}
