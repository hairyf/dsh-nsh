import { useDshContext } from "../../../hooks/use-dsh-context";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/components/observer-history.tsx */
import { Scroll, Text, View } from "nsh";
import { Empty } from "../../../components/empty";
import { ActivityIcon } from "../../../components/icons";
import { Button, colors, smColor, Spinner, Tag } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import { sanitizeChatText, sanitizeChatTitle } from "../../../utils/display";
import {
  type ChatRoomDetailData,
  compactChat,
  formatShortTime,
  phaseMeta,
  runOutcomeMeta,
  suppressionReasonLabel,
  triggerReasonLabel,
} from "../model";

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
      <View style={{ width: props.size ?? 7, height: props.size ?? 7, borderRadius: (props.size ?? 7) / 2, backgroundColor: color(), flexShrink: 0 }} />
    </If>
  );
}

export function ObserverHistory(props: {
  detail: ChatRoomDetailData;
  onOpenThread: (threadId: string) => void;
}) {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const room = () => props.detail.room;
  const channel = () => props.detail.channel;
  const runs = () => props.detail.runs;
  const phase = () => phaseMeta(room().live.phase, room().live.bufferedCount, t);
  const budgetText = () =>
    channel().budget.limit <= 0
      ? t("chatBudgetUnlimited", { used: channel().budget.used })
      : t("chatBudgetUsage", { used: channel().budget.used, limit: channel().budget.limit });

  return (
    <View style={{ minWidth: 0 }}>
      <View style={{
        flexDirection: "row",
        flexWrap: "wrap",
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}>
        <View style={{ width: ctx.contentWidth() >= 640 ? "25%" : "50%", minWidth: 0, gap: 4, paddingHorizontal: 16, paddingVertical: 12, borderRightWidth: 1, borderRightColor: colors.line }}>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("chatStatPhase")}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <PhaseDot state={phase().dot} size={phase().dot === "ongoing" ? 10 : 7} />
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
              {phase().label}
            </Text>
          </View>
        </View>

        <View style={{ width: ctx.contentWidth() >= 640 ? "25%" : "50%", minWidth: 0, gap: 4, paddingHorizontal: 16, paddingVertical: 12, borderRightWidth: 1, borderRightColor: colors.line }}>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("chatStatBuffered")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
            {t("chatStatMessagesCount", { count: room().live.bufferedCount })}
          </Text>
        </View>

        <View style={{ width: ctx.contentWidth() >= 640 ? "25%" : "50%", minWidth: 0, gap: 4, paddingHorizontal: 16, paddingVertical: 12, borderRightWidth: 1, borderRightColor: colors.line }}>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("chatStatBudget")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
            {budgetText()}
          </Text>
        </View>

        <View style={{ width: ctx.contentWidth() >= 640 ? "25%" : "50%", minWidth: 0, gap: 4, paddingHorizontal: 16, paddingVertical: 12 }}>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("chatStatCooldown")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
            {room().live.cooldownUntil
              ? t("chatStatCooldownUntil", { time: formatShortTime(room().live.cooldownUntil) })
              : t("chatStatNoCooldown")}
          </Text>
        </View>
      </View>

      <View style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}>
        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("chatRunsTitle")}</Text>
        <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
          {t("chatRunsSummary", { count: runs().length })}
        </Text>
      </View>

      <Scroll style={{ maxHeight: compactChat(ctx) ? undefined : 500 }}>
        <If when={runs().length > 0} else={
          <Empty
            style={{ minHeight: 0, gap: 10, paddingVertical: 40 }}
            title={t("chatRunsEmpty")}
            description={t("chatRunsEmptyDescription")}
            icon={<ActivityIcon width={22} height={22} />}
          />
        }>
          <View>
            <Each of={[...runs()]} key={r => r.id}>
              {(run, idx) => {
                const outcome = () => runOutcomeMeta(run().outcome);
                const suppressionText = () => suppressionReasonLabel(run().suppressionReason, t);
                return (
                  <View style={{
                    gap: 8,
                    borderTopWidth: idx() === 0 ? 0 : 1,
                    borderTopColor: colors.line,
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                  }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                        <Tag tone={outcome().tone}>{t(outcome().label)}</Tag>
                        <If when={!!run().urgency}>
                          <Tag tone={run().urgency === "urgent" ? "danger" : "quiet"}>
                            {t(run().urgency === "urgent" ? "chatRunUrgencyUrgent" : "chatRunUrgencyNormal")}
                          </Tag>
                        </If>
                        <Tag tone="outline">{triggerReasonLabel(run().triggerReason, t)}</Tag>
                        <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                          {t("chatRunMessagesCount", { count: run().messageCount })}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                          {`${run().durationMs} ms`}
                        </Text>
                        <If when={!!run().model}>
                          <Text style={{ fontSize: 11, color: colors.faint }}>{run().model!}</Text>
                        </If>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <If when={!!run().threadId}>
                          <Button
                            size="small"
                            variant="ghost"
                            label={t("chatOpenTriggerThread")}
                            onPress={() => props.onOpenThread(run().threadId!)}
                          />
                        </If>
                        <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                          {formatShortTime(run().startedAt)}
                        </Text>
                      </View>
                    </View>

                    <If when={!!run().title}>
                      <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                        {sanitizeChatTitle(run().title!)}
                      </Text>
                    </If>

                    <If when={!!run().summary}>
                      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                        {sanitizeChatText(run().summary!)}
                      </Text>
                    </If>

                    <If when={!!run().keyQuotes && run().keyQuotes!.length > 0}>
                      <View style={{ gap: 4, borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10 }}>
                        <Each of={[...(run().keyQuotes ?? [])]} key={(q, i) => `${run().id}:q:${i}`}>
                          {quote => (
                            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                              {`「${sanitizeChatText(quote())}」`}
                            </Text>
                          )}
                        </Each>
                      </View>
                    </If>

                    <If when={!!suppressionText() || !!run().reason || !!run().error}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <If when={!!suppressionText()}>
                          <Text style={{ fontSize: 11, color: colors.faint }}>{suppressionText()}</Text>
                        </If>
                        <If when={!!run().reason}>
                          <Text style={{ fontSize: 11, color: colors.faint }}>{run().reason}</Text>
                        </If>
                        <If when={!!run().error}>
                          <Text style={{ fontSize: 11, color: smColor("red") }}>{run().error!}</Text>
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
