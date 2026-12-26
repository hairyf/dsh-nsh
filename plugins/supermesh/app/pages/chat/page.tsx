/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/page.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, keepPreviousData, useQueryClient } from "nsh-query";
import {
  getApiSupermeshChatRoom,
  getApiSupermeshChatRoomChannelIdChatId,
  postApiSupermeshChatRoomChannelIdChatIdObserve,
} from "../../apis";
import { Empty } from "../../components/empty";
import { UsersRoundIcon } from "../../components/icons";
import { colors, smColor, Spinner } from "../../components/primitives";
import { channelKindOf, channelMeta, CHANNELS } from "../../config/channels";
import { keys } from "../../config/query-keys";
import { useDebouncedValue } from "../../hooks/use-debounced-value";
import { useDshContext } from "../../hooks/use-dsh-context";
import { useActions, useStore } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import type { MessagingChannelId } from "../../types/chat";
import { MessageStream } from "./components/message-stream";
import { ObserverHistory } from "./components/observer-history";
import { ObserverRules } from "./components/observer-rules";
import { RoomHeader } from "./components/room-header";
import { RoomList } from "./components/room-list";
import { type ChatMessageFilterStatus, suppressionReasonLabel } from "./model";

function ConnDot(props: { state: "done" | "ongoing" | "error" | "idle"; size?: number }) {
  const color = () =>
    props.state === "done"
      ? smColor("green")
      : props.state === "error"
        ? smColor("red")
        : props.state === "ongoing"
          ? smColor("amber")
          : colors.faint;
  return (
    <If when={props.state !== "ongoing"} else={<Spinner size={props.size ?? 10} tint={color()} />}>
      <View style={{ width: props.size ?? 6, height: props.size ?? 6, borderRadius: (props.size ?? 6) / 2, backgroundColor: color(), flexShrink: 0 }} />
    </If>
  );
}

function RoomDetailPane(props: {
  channelId: MessagingChannelId;
  chatId: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const isBotChannel = () => CHANNELS[channelKindOf(props.channelId)].category === "bot";
  const subTab = () => (isBotChannel() ? "messages" : useStore(state => state.chat.subTab));
  const { setChatSubTab, openThread } = useActions();

  const msgQuery = signal("");
  const statusFilter = signal<ChatMessageFilterStatus>("all");
  const includeDismissed = signal(true);
  const observeFeedback = signal<string | null>(null);
  const observeError = signal<string | null>(null);

  const debouncedMsgQuery = useDebouncedValue(() => msgQuery().trim());
  const detailQueryParams = () => ({
    ...(debouncedMsgQuery() ? { query: debouncedMsgQuery() } : {}),
    ...(statusFilter() !== "all" ? { status: statusFilter() } : {}),
    includeDismissed: includeDismissed() ? "true" : "false",
  });

  const detail = createQuery(() => ({
    queryKey: keys.chatRoomDetail(props.channelId, props.chatId, detailQueryParams()),
    queryFn: () => getApiSupermeshChatRoomChannelIdChatId(
      { channelId: props.channelId, chatId: encodeURIComponent(props.chatId) },
      detailQueryParams(),
    ),
    refetchInterval: 5_000,
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: keepPreviousData,
  }));

  const observeMutation = createMutation(() => ({
    mutationFn: () => postApiSupermeshChatRoomChannelIdChatIdObserve({
      channelId: props.channelId,
      chatId: encodeURIComponent(props.chatId),
    }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.chatRooms() }),
      client.invalidateQueries({ queryKey: keys.chatRoomDetail(props.channelId, props.chatId) }),
      client.invalidateQueries({ queryKey: keys.topic }),
      client.invalidateQueries({ queryKey: keys.trigger }),
    ]),
  }));

  const handleObserveNow = (): void => {
    if (observeMutation.isPending)
      return;
    observeFeedback.set(null);
    observeError.set(null);
    observeMutation.mutate(undefined, {
      onSuccess: (res) => {
        if (res.status === "triggered")
          observeFeedback.set(t("chatObserveTriggered"));
        else if (res.status === "ignored")
          observeFeedback.set(t("chatObserveIgnored", { reason: res.reason ?? "" }));
        else if (res.status === "empty_buffer")
          observeFeedback.set(t("chatObserveEmptyBuffer"));
        else if (res.status === "suppressed")
          observeFeedback.set(t("chatObserveSuppressed", { reason: suppressionReasonLabel(res.reason, t) || res.reason || "" }));
        else
          observeError.set(t("chatObserveFailed", { error: res.reason ?? "" }));
      },
      onError: (error: unknown) => {
        observeError.set(t("chatObserveFailed", { error: error instanceof Error ? error.message : "" }));
      },
    });
  };

  return (
    <If when={!detail.error} else={
      <View style={{
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        padding: 20,
      }}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
          {t("chatDetailLoadFailed", { error: detail.error instanceof Error ? detail.error.message : String(detail.error) })}
        </Text>
      </View>
    }>
      <If when={!detail.isLoading && !!detail.data} else={
        <View style={{
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          padding: 20,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("chatDetailLoading")}</Text>
        </View>
      }>
        <View style={{
          minWidth: 0,
          overflow: "hidden",
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
        }}>
          <RoomHeader
            detail={detail.data!}
            subTab={subTab()}
            observing={observeMutation.isPending}
            observeFeedback={observeFeedback()}
            observeError={observeError()}
            onSubTabChange={setChatSubTab}
            onObserveNow={handleObserveNow}
            onBack={props.onBack}
          />

          <If when={subTab() === "messages"}>
            <MessageStream
              detail={detail.data!}
              query={msgQuery()}
              statusFilter={statusFilter()}
              includeDismissed={includeDismissed()}
              onQueryChange={next => msgQuery.set(next)}
              onStatusFilterChange={next => statusFilter.set(next)}
              onIncludeDismissedChange={next => includeDismissed.set(next)}
              onOpenThread={openThread}
            />
          </If>

          <If when={subTab() === "observer"}>
            <ObserverHistory detail={detail.data!} onOpenThread={openThread} />
          </If>

          <If when={subTab() === "rules"}>
            <ObserverRules detail={detail.data!} />
          </If>
        </View>
      </If>
    </If>
  );
}

export function Chat() {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const chatState = () => useStore(state => state.chat);
  const { selectChatRoom, setChatFilters, go } = useActions();
  const mobileDetailOpen = signal(false);

  const debouncedQuery = useDebouncedValue(() => chatState().query.trim());
  const listQueryParams = () => ({
    ...(chatState().channelFilter !== "all" ? { channel: chatState().channelFilter } : {}),
    scope: chatState().scopeFilter,
    ...(debouncedQuery() ? { query: debouncedQuery() } : {}),
  });

  const roomsQuery = createQuery(() => ({
    queryKey: keys.chatRooms(listQueryParams()),
    queryFn: () => getApiSupermeshChatRoom(listQueryParams()),
    refetchInterval: 5_000,
    placeholderData: keepPreviousData,
  }));

  const channels = () => roomsQuery.data?.channels ?? [];
  const rooms = () => roomsQuery.data?.rooms ?? [];
  const activeRoom = () => {
    const sel = chatState().selected;
    const list = rooms();
    return (sel
      ? list.find(item => item.channelId === sel.channelId && item.chatId === sel.chatId)
      : undefined) ?? list[0] ?? null;
  };
  const isCompact = () => Boolean(ctx.compact?.());

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }} accessibilityLabel={t("tabChats")}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <View style={{ minWidth: 0, gap: 4 }}>
          <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: "500", color: colors.text }}>{t("chatTitle")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("chatDescription")}</Text>
        </View>

        <If when={channels().length > 0}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Each of={[...channels()]} key={ch => ch.channelId}>
              {ch => {
                const dotState = () =>
                  ch().connectionStatus === "connected"
                    ? "done"
                    : ch().connectionStatus === "connecting"
                      ? "ongoing"
                      : ch().connectionStatus === "error"
                        ? "error"
                        : "idle";
                const budgetText = () =>
                  ch().budget.limit <= 0
                    ? t("chatBudgetUnlimited", { used: ch().budget.used })
                    : t("chatBudgetUsage", { used: ch().budget.used, limit: ch().budget.limit });
                const renderIcon = () => {
                  const IconComp = channelMeta(ch().channelId).icon;
                  return <IconComp width={14} height={14} />;
                };
                return (
                  <View style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}>
                    {renderIcon()}
                    <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{ch().name}</Text>
                    <ConnDot state={dotState()} size={dotState() === "ongoing" ? 10 : 6} />
                    <If when={CHANNELS[channelKindOf(ch().channelId)].category !== "bot"}>
                      <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                        {`${t("chatBudgetLabel")} ${budgetText()}`}
                      </Text>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      <View style={{
        flexDirection: isCompact() ? "column" : "row",
        alignItems: isCompact() ? "stretch" : "flex-start",
        gap: 16,
        minWidth: 0,
      }}>
        <If when={!isCompact() || !(mobileDetailOpen() && activeRoom())}>
          <View style={{ width: isCompact() ? "100%" : 300, flexShrink: 0 }}>
            <RoomList
              rooms={rooms()}
              selected={activeRoom() ? { channelId: activeRoom()!.channelId, chatId: activeRoom()!.chatId } : null}
              channelFilter={chatState().channelFilter}
              scopeFilter={chatState().scopeFilter}
              query={chatState().query}
              loading={roomsQuery.isLoading}
              error={roomsQuery.error ? (roomsQuery.error instanceof Error ? roomsQuery.error.message : String(roomsQuery.error)) : null}
              onChannelFilterChange={channelFilter => setChatFilters({ channelFilter })}
              onScopeFilterChange={scopeFilter => setChatFilters({ scopeFilter })}
              onQueryChange={query => setChatFilters({ query })}
              onSelect={(room) => {
                selectChatRoom({ channelId: room.channelId, chatId: room.chatId });
                mobileDetailOpen.set(true);
              }}
              onOpenChannels={() => go("channel")}
            />
          </View>
        </If>

        <If when={!isCompact() || mobileDetailOpen() || !activeRoom()}>
          <View style={{ flex: isCompact() ? undefined : 1, width: isCompact() ? "100%" : undefined, minWidth: 0 }}>
            <If when={!!activeRoom()} else={
              <View style={{
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                paddingVertical: 48,
              }}>
                <Empty
                  style={{ minHeight: 0, gap: 10 }}
                  title={t("chatSelectRoomEmpty")}
                  description={t("chatSelectRoomDescription")}
                  icon={<UsersRoundIcon width={24} height={24} />}
                />
              </View>
            }>
              <Each of={activeRoom() ? [activeRoom()!] : []} key={r => `${r.channelId}:${r.chatId}`}>
                {room => (
                  <RoomDetailPane
                    channelId={room().channelId}
                    chatId={room().chatId}
                    onBack={() => mobileDetailOpen.set(false)}
                  />
                )}
              </Each>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}
