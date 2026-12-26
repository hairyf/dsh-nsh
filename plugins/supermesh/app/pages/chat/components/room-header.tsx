/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/components/room-header.tsx */
import { Scroll, Text, View } from "nsh";
import { CompactId } from "../../../components/compact-id";
import { ArrowLeftIcon } from "../../../components/icons";
import { Button, colors, Press, Segmented, smColor, Tag } from "../../../components/primitives";
import { channelKindOf, channelMeta, CHANNELS } from "../../../config/channels";
import { useDshContext } from "../../../hooks/use-dsh-context";
import { useTranslation } from "../../../hooks/use-translation";
import type { ChatDetailSubTab } from "../../../store";
import { type ChatRoomDetailData, formatChatRoomTitle, formatShortTime } from "../model";

export function RoomHeader(props: {
  detail: ChatRoomDetailData;
  subTab: ChatDetailSubTab;
  observing: boolean;
  observeFeedback: string | null;
  observeError: string | null;
  onSubTabChange: (next: ChatDetailSubTab) => void;
  onObserveNow: () => void;
  onBack: () => void;
}) {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const room = () => props.detail.room;
  const policy = () => props.detail.policy;
  const supportsObserver = () => CHANNELS[channelKindOf(room().channelId)].category !== "bot";
  const roomTitle = () => formatChatRoomTitle(room(), t);
  const canObserve = () =>
    room().scope === "group" && room().live.bufferedCount > 0 && !props.observing && room().live.phase !== "evaluating";
  const isCompact = () => Boolean(ctx.compact?.());

  const subTabs = (): readonly { value: ChatDetailSubTab; label: string }[] => {
    const messagesTab = { value: "messages" as const, label: `${t("chatSubTabMessages")} (${props.detail.totalMessages})` };
    return supportsObserver()
      ? [
          messagesTab,
          { value: "observer", label: `${t("chatSubTabObserver")} (${props.detail.runs.length})` },
          { value: "rules", label: t("chatSubTabRules") },
        ]
      : [messagesTab];
  };

  const renderIcon = () => {
    const IconComp = channelMeta(room().channelId).icon;
    return <IconComp width={16} height={16} />;
  };

  return (
    <View style={{ gap: 12, borderBottomWidth: 1, borderBottomColor: colors.line, paddingHorizontal: 16, paddingVertical: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 160, gap: 4 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <If when={isCompact()}>
              <Press
                onPress={props.onBack}
                accessibilityLabel={t("chatBackToList")}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <ArrowLeftIcon width={14} height={14} tintColor={colors.muted} />
              </Press>
            </If>
            {renderIcon()}
            <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
              {roomTitle().text}
            </Text>
            <Tag tone="quiet">{room().scope === "direct" ? t("chatRoomScopeDirect") : t("chatRoomScopeGroup")}</Tag>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <CompactId value={room().chatId} head={8} tail={7} copyable />
            <If when={supportsObserver() && room().scope === "group"}>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                {t("chatRulesPolicyHint", {
                  count: policy().passiveMessageCount,
                  interval: policy().passiveIntervalSeconds,
                  quiet: policy().observer.quietSeconds,
                  forceCount: policy().observer.forceMessageCount,
                  forceWait: policy().observer.forceWaitSeconds,
                  cooldown: policy().observer.cooldownSeconds,
                })}
              </Text>
            </If>
            <If when={supportsObserver() && !!room().live.nextEvaluateAt}>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                {t("chatStatNextEvaluate", { time: formatShortTime(room().live.nextEvaluateAt) })}
              </Text>
            </If>
          </View>
        </View>

        <If when={supportsObserver() && room().scope === "group"}>
          <Button
            size="small"
            variant="secondary"
            disabled={!canObserve()}
            label={props.observing || room().live.phase === "evaluating" ? t("chatObservingNow") : t("chatObserveNow")}
            onPress={props.onObserveNow}
          />
        </If>
      </View>

      <If when={!!props.observeFeedback}>
        <View style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.well,
          paddingHorizontal: 12,
          paddingVertical: 6,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{props.observeFeedback!}</Text>
        </View>
      </If>

      <If when={!!props.observeError}>
        <View style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: smColor("red"),
          paddingHorizontal: 12,
          paddingVertical: 6,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>{props.observeError!}</Text>
        </View>
      </If>

      <If when={supportsObserver()}>
        <Scroll horizontal>
          <Segmented
            size="small"
            options={subTabs()}
            value={props.subTab}
            onChange={props.onSubTabChange}
          />
        </Scroll>
      </If>
    </View>
  );
}
