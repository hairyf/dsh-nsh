/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/page.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshPending,
  getApiSupermeshProcessing,
  postApiSupermeshProcessing,
} from "../../apis";
import { ConfirmAction } from "../../components/confirm-action";
import { formatActionError } from "../../components/action-error";
import { refreshTickets } from "../../config/refresh";
import { Button, Tag, keys, Segmented, smColor, smTint, colors } from "../../components/primitives";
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
  const view = () => useStore(state => state.overview.view);
  const { go: navigate, setOverviewView } = useActions();
  // @container: measure after panel padding, not the desktop window or device class.
  const width = signal(0);
  const summaryRow = () => width() >= 800;
  const actionRow = () => width() >= 920;

  const tabs = (): { value: OverviewView; label: string }[] => [
    { value: "needs-action", label: t("overviewNeedsAction") },
    { value: "hierarchy", label: t("overviewHierarchy") },
  ];

  const pending = createQuery(() => ({
    queryKey: keys.pending,
    queryFn: () => getApiSupermeshPending(),
    refetchOnMount: "always",
    refetchInterval: 15_000,
  }));

  const client = useQueryClient();
  const processing = createQuery(() => ({
    queryKey: keys.processing,
    queryFn: () => getApiSupermeshProcessing(),
    refetchOnMount: "always",
    refetchInterval: 15_000,
  }));
  const paused = () => !!processing.data?.paused;
  const target = signal<boolean | null>(null);
  const receipt = signal("");
  const toggle = createMutation(() => ({
    mutationFn: (paused: boolean) => postApiSupermeshProcessing({ paused }),
    onSuccess: (result) => {
      target.set(null);
      receipt.set(
        result.paused
          ? t("processingPausedReceipt")
          : t("processingResumedReceipt", { count: result.resumedTriggers }),
      );
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.processing }),
        refreshTickets(client),
      ]);
    },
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
    <View testID="sm-overview" onLayout={({ bounds }) => width.set(bounds.size.width)}
      accessibilityLabel={t("actionCenterTitle")} style={{ gap: 20, paddingBottom: 40, minWidth: 0 }}>
      <View
        accessibilityLabel={t("actionCenterRuntimeSummary")}
        style={{
          flexDirection: summaryRow() ? "row" : "column",
          gap: 16,
          minWidth: 0,
        }}
      >
        <View testID="sm-channel" style={{ flex: summaryRow() ? 1 : undefined, minWidth: 0 }}>
          <ChannelCard row={summaryRow()} onMore={() => navigate("channel")} />
        </View>
        <View testID="sm-activity" style={{ flex: summaryRow() ? 1 : undefined, minWidth: 0 }}>
          <ActivityCard row={summaryRow()} onMore={() => navigate("trigger")} />
        </View>
        <View testID="sm-task" style={{ flex: summaryRow() ? 1 : undefined, minWidth: 0 }}>
          <TaskCard row={summaryRow()} onMore={() => navigate("ticket")} />
        </View>
      </View>

      <View accessibilityLabel={t("processingControl")} style={{ gap: 8 }}>
        <View class="flex-row flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <If when={!!processing.data}>
            <Tag tone={paused() ? "warn" : "success"}>
              {t(paused() ? "processingPaused" : "processingRunning")}
            </Tag>
          </If>
          <Text class="flex-1 text-xs text-muted-foreground" style={{ minWidth: 72 }}>
            {t("processingHint")}
          </Text>
          <Button
            testID="sm-processing"
            size="small"
            variant="secondary"
            disabled={!processing.data || toggle.isPending}
            label={t(paused() ? "processingResume" : "processingPause")}
            onPress={() => {
              toggle.reset();
              receipt.set("");
              target.set(!paused());
            }}
          />
        </View>
        <If when={!!processing.error}>
          <Text class="text-xs" style={{ color: smColor("red") }}>
            {formatActionError(processing.error, t)}
          </Text>
        </If>
        <If when={!!receipt()}>
          <Text class="text-xs" style={{ color: smColor("green") }}>
            {receipt()}
          </Text>
        </If>
        <ConfirmAction
          open={target() !== null}
          pending={toggle.isPending}
          error={toggle.error}
          title={t(target() ? "processingPauseTitle" : "processingResumeTitle")}
          description={t(target() ? "processingPauseDescription" : "processingResumeDescription")}
          dismiss={t("processingDismiss")}
          confirm={
            toggle.isPending
              ? t(target() ? "processingPausing" : "processingResuming")
              : t(target() ? "processingPause" : "processingResume")
          }
          onClose={() => target.set(null)}
          onConfirm={() => toggle.mutate(target()!)}
        />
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
              flexDirection: actionRow() ? "row" : "column",
              alignItems: actionRow() ? "flex-start" : "stretch",
              gap: 16,
              minWidth: 0,
            }}
          >
            <View testID="sm-asks" style={{ flex: actionRow() ? 1 : undefined, minWidth: 0 }}>
              <AskCard
                asks={pendingAsks()}
                loading={pending.isLoading}
                error={pendingError()}
              />
            </View>
            <View testID="sm-results" style={{ flex: actionRow() ? 1 : undefined, minWidth: 0 }}>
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
