/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/activity-card.tsx */
import { signal, Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshTriggerStats } from "../../../apis";
import { ActivityIcon } from "../../../components/icons";
import { colors, keys, smColor } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import { ActivityChart } from "./activity-chart";
import { SummaryCard } from "./summary-card";

export function ActivityCard(props: { row: boolean; onMore: () => void }) {
  const { t } = useTranslation();
  const textWidth = signal(0);
  const statsQuery = createQuery(() => ({
    queryKey: keys.triggerStats,
    queryFn: () => getApiSupermeshTriggerStats(),
    refetchInterval: 30_000,
  }));
  const metrics = () => ({
    received: statsQuery.data?.received ?? 0,
    filtered: statsQuery.data?.filtered ?? 0,
    rate: statsQuery.data?.rate ?? 0,
  });

  return (
    <SummaryCard
      row={props.row}
      title={t("overviewReceived")}
      meta={t("overviewLastDay")}
      icon={<ActivityIcon width={18} height={18} color={colors.text} style={{ flexShrink: 0 }} />}
      actionLabel={t("overviewMoreActivity")}
      onMore={props.onMore}
      background={
        <If when={!statsQuery.error}>
          <ActivityChart textWidth={textWidth()} buckets={statsQuery.data?.buckets ?? []} />
        </If>
      }
    >
      <If
        when={!statsQuery.error}
        else={
          <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {statsQuery.error instanceof Error ? statsQuery.error.message : t("commonError")}
          </Text>
        }
      >
        <If
          when={!statsQuery.isLoading}
          else={
            <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          }
        >
          <View testID="sm-stats" onLayout={({ bounds }) => textWidth.set(bounds.size.width)}
            style={{ flexGrow: 1, alignSelf: "flex-start", maxWidth: "100%" }}>
            <View
              accessibilityLabel={`${t("overviewReceived")} ${metrics().rate}${t("overviewPerHour")}`}
              style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}
            >
              <Text style={{ fontSize: 34, lineHeight: 40, fontWeight: "600", letterSpacing: -0.6, color: colors.text, fontVariant: ["tabular-nums"] }}>
                {String(metrics().rate)}
              </Text>
              <Text style={{ fontSize: 14, color: colors.muted }}>
                {t("overviewPerHour")}
              </Text>
            </View>
            <View style={{ marginTop: "auto", gap: 4 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("overviewTotalMessages")}</Text>
                <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {`${metrics().received} ${t("overviewItems")}`}
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("overviewFiltered")}</Text>
                <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {`${metrics().filtered} ${t("overviewItems")}`}
                </Text>
              </View>
            </View>
          </View>
        </If>
      </If>
    </SummaryCard>
  );
}
