/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/page.tsx */
import { Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshPending } from "../../apis";
import { keys, Segmented, smColor, smTint, colors } from "../../components/primitives";
import { useDshContext } from "../../hooks/use-dsh-context";
import { useActions, useStore } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import type { OverviewView } from "../../types";
import { ActivityCard } from "./components/activity-card";
import { AskCard } from "./components/ask-card";
import { BlockedCard } from "./components/blocked-card";
import { ChannelCard } from "./components/channel-card";
import { Graph } from "./components/graph";
import { ReadyResultsCard } from "./components/ready-results-card";
import { StatusTag } from "./components/status-tag";
import { TaskCard } from "./components/task-card";

export function Overview() {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const view = () => useStore(state => state.overview.view);
  const { go: navigate, setOverviewView } = useActions();
  const compact = () => ctx.compact();

  const tabs = (): { value: OverviewView; label: string }[] => [
    { value: "needs-action", label: t("overviewNeedsAction") },
    { value: "hierarchy", label: t("overviewHierarchy") },
  ];

  const pending = createQuery(() => ({
    queryKey: keys.pending,
    queryFn: () => getApiSupermeshPending(),
    refetchInterval: 15_000,
  }));

  const pendingAsks = () => pending.data?.pendingAsks ?? [];
  const readyResults = () => pending.data?.readyResults ?? [];
  const pendingError = () =>
    pending.error instanceof Error
      ? pending.error
      : pending.error
        ? new Error(String(pending.error))
        : null;

  return (
    <View accessibilityLabel={t("actionCenterTitle")} style={{ gap: 20, paddingBottom: 40, minWidth: 0 }}>
      <View
        accessibilityLabel={t("actionCenterRuntimeSummary")}
        style={{
          flexDirection: compact() ? "column" : "row",
          gap: 16,
          minWidth: 0,
        }}
      >
        <View style={{ flex: compact() ? undefined : 1, minWidth: 0 }}>
          <ChannelCard onMore={() => navigate("channel")} />
        </View>
        <View style={{ flex: compact() ? undefined : 1, minWidth: 0 }}>
          <ActivityCard onMore={() => navigate("trigger")} />
        </View>
        <View style={{ flex: compact() ? undefined : 1, minWidth: 0 }}>
          <TaskCard onMore={() => navigate("ticket")} />
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Segmented
          size="small"
          value={view()}
          onChange={setOverviewView}
          options={tabs()}
        />
        <StatusTag />
      </View>

      <View style={{ gap: 20, minWidth: 0 }}>
        <If
          when={view() !== "hierarchy"}
          else={<Graph />}
        >
          <If when={!!pendingError()}>
            <View
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: smTint("red", 0.4),
                backgroundColor: smTint("red", 0.08),
                paddingHorizontal: 14,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
                {pendingError()!.message || t("commonError")}
              </Text>
            </View>
          </If>

          <If when={pending.isLoading && !pending.data}>
            <Text style={{ fontSize: 12, lineHeight: 20, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          </If>

          <View
            style={{
              flexDirection: compact() ? "column" : "row",
              alignItems: compact() ? "stretch" : "flex-start",
              gap: 16,
              minWidth: 0,
            }}
          >
            <View style={{ flex: compact() ? undefined : 1, minWidth: 0 }}>
              <AskCard
                asks={pendingAsks()}
                loading={pending.isLoading}
                error={pendingError()}
              />
            </View>
            <View style={{ flex: compact() ? undefined : 1, minWidth: 0 }}>
              <ReadyResultsCard
                results={readyResults()}
                loading={pending.isLoading}
                error={pendingError()}
              />
            </View>
          </View>

          <BlockedCard />
        </If>
      </View>
    </View>
  );
}
