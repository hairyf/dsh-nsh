import { useDshContext } from "../../../hooks/use-dsh-context";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/components/room-list.tsx */
import { Scroll, Text, View } from "nsh";
import { Empty } from "../../../components/empty";
import { UsersRoundIcon } from "../../../components/icons";
import { Button, colors, Input, inputLook, Press, Segmented, smColor, smTint, Spinner, Tag } from "../../../components/primitives";
import { channelKindOf, channelMeta, CHANNELS } from "../../../config/channels";
import { useTranslation } from "../../../hooks/use-translation";
import type { MessagingChannelId } from "../../../types/chat";
import { middleEllipsis } from "../../../utils/display";
import { type ChatRoomItem, compactChat, formatChatRoomPreview, formatChatRoomTitle, formatShortTime, phaseMeta } from "../model";

function PhaseDot(props: { state: "done" | "ongoing" | "error" | "idle"; size?: number }) {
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

export function RoomList(props: {
  rooms: readonly ChatRoomItem[];
  selected: { channelId: MessagingChannelId; chatId: string } | null;
  channelFilter: "all" | MessagingChannelId;
  scopeFilter: "group" | "all";
  query: string;
  loading: boolean;
  error: string | null;
  onChannelFilterChange: (next: "all" | MessagingChannelId) => void;
  onScopeFilterChange: (next: "group" | "all") => void;
  onQueryChange: (next: string) => void;
  onSelect: (room: ChatRoomItem) => void;
  onOpenChannels: () => void;
}) {
  const ctx = useDshContext();
  const { t } = useTranslation();

  const channelTabs = (): readonly { value: "all" | MessagingChannelId; label: string }[] => [
    { value: "all", label: t("chatFilterAllChannels") },
    { value: "feishu", label: t("triggerFeishu") },
    { value: "qq", label: t("triggerQq") },
    { value: "ds-bot", label: t("triggerDsBot") },
  ];

  const scopeTabs = (): readonly { value: "group" | "all"; label: string }[] => [
    { value: "group", label: t("chatScopeGroupOnly") },
    { value: "all", label: t("chatScopeAll") },
  ];

  return (
    <View style={{
      minWidth: 0,
      overflow: "hidden",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    }}>
      <View style={{ gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line, padding: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Scroll horizontal style={{ flexShrink: 1 }}>
            <Segmented
              size="small"
              options={channelTabs()}
              value={props.channelFilter}
              onChange={props.onChannelFilterChange}
            />
          </Scroll>
          <Segmented
            size="small"
            options={scopeTabs()}
            value={props.scopeFilter}
            onChange={props.onScopeFilterChange}
          />
        </View>
        <Input
          {...inputLook({ style: { fontSize: 12 } })}
          value={props.query}
          placeholder={t("chatSearchRoomsPlaceholder")}
          accessibilityLabel={t("chatSearchRoomsPlaceholder")}
          onChange={({ value }) => props.onQueryChange(value)}
        />
        <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
          {t("chatRoomCount", { count: props.rooms.length })}
        </Text>
      </View>

      <Scroll style={{ maxHeight: compactChat(ctx) ? undefined : 680 }}>
        <If when={!props.error} else={
          <Text style={{ paddingHorizontal: 14, paddingVertical: 20, fontSize: 12, lineHeight: 18, color: smColor("red") }}>
            {t("chatRoomsLoadFailed", { error: props.error! })}
          </Text>
        }>
          <If when={!props.loading} else={
            <Text style={{ paddingHorizontal: 14, paddingVertical: 20, fontSize: 12, lineHeight: 18, color: colors.muted }}>
              {t("chatRoomsLoading")}
            </Text>
          }>
            <If when={props.rooms.length > 0} else={
              <Empty
                style={{ minHeight: 0, gap: 12, paddingHorizontal: 16, paddingVertical: 32 }}
                title={t("chatRoomsEmpty")}
                description={t("chatRoomsEmptyDescription")}
                icon={<UsersRoundIcon width={22} height={22} />}
              >
                <Button size="small" variant="secondary" label={t("chatOpenChannels")} onPress={props.onOpenChannels} />
              </Empty>
            }>
              <View>
                <Each of={[...props.rooms]} key={r => `${r.channelId}:${r.chatId}`}>
                  {(room, idx) => {
                    const active = () =>
                      props.selected?.channelId === room().channelId && props.selected?.chatId === room().chatId;
                    const roomTitle = () => formatChatRoomTitle(room(), t);
                    const preview = () => formatChatRoomPreview(room());
                    const phase = () => phaseMeta(room().live.phase, room().live.bufferedCount, t);
                    const renderIcon = () => {
                      const IconComp = channelMeta(room().channelId).icon;
                      return <IconComp width={14} height={14} />;
                    };
                    return (
                      <View style={{ borderTopWidth: idx() === 0 ? 0 : 1, borderTopColor: colors.line }}>
                        <Press
                          onPress={() => props.onSelect(room())}
                          accessibilityLabel={roomTitle().text}
                          style={{
                            width: "100%",
                            gap: 6,
                            paddingHorizontal: 14,
                            paddingVertical: 12,
                            borderLeftWidth: 2,
                            borderLeftColor: active() ? smColor("blue") : "transparent",
                            backgroundColor: active() ? colors.well : "transparent",
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                              {renderIcon()}
                              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                                {roomTitle().text}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"], flexShrink: 0 }}>
                              {formatShortTime(room().lastMessageAt)}
                            </Text>
                          </View>

                          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                            <If
                              when={room().scope !== "direct" && CHANNELS[channelKindOf(room().channelId)].category !== "bot"}
                              else={<Tag tone="quiet">{t(room().scope === "direct" ? "chatRoomScopeDirect" : "chatRoomScopeGroup")}</Tag>}
                            >
                              <View style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 4,
                                height: 20,
                                borderRadius: 6,
                                paddingHorizontal: 7,
                                backgroundColor: phase().tone === "info"
                                  ? smTint("blue", 0.13)
                                  : phase().tone === "success"
                                    ? smTint("green", 0.13)
                                    : phase().tone === "warn"
                                      ? smTint("amber", 0.14)
                                      : "transparent",
                              }}>
                                <PhaseDot state={phase().dot} size={phase().dot === "ongoing" ? 10 : 6} />
                                <Text style={{
                                  fontSize: 11,
                                  fontWeight: "500",
                                  color: phase().tone === "info"
                                    ? smColor("blue")
                                    : phase().tone === "success"
                                      ? smColor("green")
                                      : phase().tone === "warn"
                                        ? smColor("amber")
                                        : colors.faint,
                                  fontVariant: ["tabular-nums"],
                                }}>
                                  {phase().label}
                                </Text>
                              </View>
                            </If>
                            <If when={!room().listened}>
                              <Tag tone="quiet">{t("chatRoomUnlistened")}</Tag>
                            </If>
                            <Text style={{ marginLeft: "auto", fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                              {t("chatStatMessagesCount", { count: room().archivedCount })}
                            </Text>
                          </View>

                          <If when={!!preview()} else={
                            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, numberOfLines: 1 }}>
                              {middleEllipsis(room().chatId, { head: 8, tail: 7 })}
                            </Text>
                          }>
                            <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted, numberOfLines: 1 }}>
                              {preview()}
                            </Text>
                          </If>
                        </Press>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </If>
        </If>
      </Scroll>
    </View>
  );
}
