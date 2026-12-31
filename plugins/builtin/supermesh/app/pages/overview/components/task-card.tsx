/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/task-card.tsx */
import { Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshTicketCount } from "../../../apis";
import { TasksIcon } from "../../../components/icons";
import { colors, keys, smColor } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import type { OverviewTaskSegment } from "../../../types";
import { SummaryCard } from "./summary-card";
import { TaskChart } from "./task-chart";

export function TaskCard(props: { row: boolean; onMore: () => void }) {
  const { t } = useTranslation();
  const query = createQuery(() => ({
    queryKey: keys.ticketCount,
    queryFn: () => getApiSupermeshTicketCount(),
    refetchInterval: 30_000,
  }));

  const segments = (): OverviewTaskSegment[] => {
    const counts = query.data;
    return [
      { name: "overviewInProgress", color: smColor("blue"), value: (counts?.queued ?? 0) + (counts?.running ?? 0) },
      { name: "ticketStatusReady", color: smColor("amber"), value: counts?.ready ?? 0 },
      { name: "ticketStatusDone", color: smColor("green"), value: counts?.done ?? 0 },
    ];
  };

  return (
    <SummaryCard
      row={props.row}
      title={t("overviewTaskSummary")}
      icon={<TasksIcon width={18} height={18} color={colors.text} style={{ flexShrink: 0 }} />}
      actionLabel={t("overviewMoreTasks")}
      onMore={props.onMore}
    >
      <If
        when={!query.error}
        else={
          <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {query.error instanceof Error ? query.error.message : t("commonError")}
          </Text>
        }
      >
        <If
          when={!query.isLoading}
          else={
            <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          }
        >
          <View style={{ flexGrow: 1, minHeight: 112, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <View testID="sm-legend" style={{ flexShrink: 0, alignSelf: "stretch" }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                <Text style={{ fontSize: 34, lineHeight: 40, fontWeight: "600", letterSpacing: -0.6, color: colors.text, fontVariant: ["tabular-nums"] }}>
                  {String(query.data?.all ?? 0)}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {t("ticketItemsUnit")}
                </Text>
              </View>
              <View style={{ marginTop: "auto", gap: 4 }}>
                <Each of={segments()} key={seg => seg.name}>
                  {seg => (
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 20 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: seg().color, flexShrink: 0 }} />
                        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted, numberOfLines: 1 }}>
                          {t(seg().name)}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted, textAlign: "right", fontVariant: ["tabular-nums"] }}>
                        {String(seg().value)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
            <TaskChart segments={segments()} />
          </View>
        </If>
      </If>
    </SummaryCard>
  );
}
