import { useDshContext } from "../../../hooks/use-dsh-context";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/components/summary.tsx */
import { Text, View } from "nsh";
import { createQuery, keepPreviousData } from "nsh-query";
import { getApiSupermeshTopicCount } from "../../../apis";
import type * as Types from "../../../apis/index.type";
import { colors, Press, smColor } from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { type DeliveryStatus, STATUSES } from "../model";

export interface TriggerFiltersForCount {
  query?: string;
  channel?: string;
  kind?: string;
  mentionedOnly?: string;
}

export function Summary(props: { filters: TriggerFiltersForCount }) {
  const columns = () => ctx.contentWidth() >= 740 ? 5 : 2;
  const ctx = useDshContext();
  const { t } = useTranslation();
  const { setTriggerFilters } = useActions();
  const selected = () => useStore(state => state.trigger.filters.status);
  const params = () =>
    Object.fromEntries(
      Object.entries(props.filters).filter(([, value]) => value !== undefined && value !== ""),
    );

  const counts = createQuery(() => ({
    queryKey: keys.topicCount(params()),
    queryFn: () => getApiSupermeshTopicCount(params()),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  }));

  const cards = (): { value: "all" | DeliveryStatus; label: string; count: number; color: string }[] => {
    const data = counts.data as Types.GetApiSupermeshTopicCountResponse | undefined;
    return [
      { value: "all", label: t("triggerReceived"), count: data?.all ?? 0, color: colors.text },
      ...(["pending", "done", "stalled", "filtered"] as const).map(value => ({
        value,
        label: t(STATUSES[value].label),
        count: data?.[value] ?? 0,
        color: value === "filtered"
          ? colors.faint
          : value === "stalled"
            ? smColor("red")
            : value === "done"
              ? smColor("green")
              : smColor("blue"),
      })),
    ];
  };

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }} accessibilityLabel={t("triggerSummary")}>
      <Each of={cards()} key={c => c.value}>
        {card => {
          const active = () => selected() === card().value;
          return (
            <Press
              hoverStyle={{ backgroundColor: colors.raised }}
              onPress={() => setTriggerFilters({ status: card().value })}
              accessibilityLabel={`${card().label} ${card().count}`}
              style={{
                width: Math.max(0, (ctx.contentWidth() + 12) / columns() - 12),
                minWidth: 0,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: active() ? smColor("blue") : colors.border,
                backgroundColor: colors.surface,
                paddingHorizontal: 16,
                paddingVertical: 14,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: card().color, flexShrink: 0 }} />
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted, numberOfLines: 1 }}>{card().label}</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <Text style={{ fontSize: 26, lineHeight: 32, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] }}>
                  {String(card().count)}
                </Text>
                <Text style={{ fontSize: 12, color: colors.faint }}>{t("triggerTopicsUnit")}</Text>
              </View>
            </Press>
          );
        }}
      </Each>
    </View>
  );
}
