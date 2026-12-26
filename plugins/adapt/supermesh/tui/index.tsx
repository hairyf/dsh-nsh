import { Scroll, Text, View } from "nsh";
import { createQuery, QueryClientProvider } from "nsh-query";
import { colors, Badge, Card, Row, Spinner, Status } from "../../../../client/components/gallery-ui/index";
import type { Surface } from "../../../../client/tui/side-panel/surface";
import type { TuiPluginAdapter } from "../../types";
import { api, asArray, errText, queryKeys, supermeshQueryClient, type SmPending, type SmStatus, type SmTicketCounts } from "../api";
import { supermeshMeta } from "../meta";

function SupermeshTuiBody(props: { ctx: Surface }) {
  const { store, t } = props.ctx;
  const zh = () => store.settings().lang === "zh-CN";
  const statusQuery = createQuery<SmStatus>(() => ({
    queryKey: queryKeys.status,
    queryFn: () => api.getStatus(store),
    refetchInterval: 10_000,
  }));
  const countsQuery = createQuery<SmTicketCounts>(() => ({
    queryKey: queryKeys.ticketCount,
    queryFn: () => api.getTicketCounts(store),
    refetchInterval: 15_000,
  }));
  const pendingQuery = createQuery<SmPending>(() => ({
    queryKey: queryKeys.pending,
    queryFn: () => api.getPending(store),
    refetchInterval: 15_000,
  }));
  const asks = () => asArray(pendingQuery.data?.pendingAsks);
  const results = () => asArray(pendingQuery.data?.readyResults);

  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ gap: 1 }}>
      <Card title={t(supermeshMeta.title.zh, supermeshMeta.title.en)}>
        <If when={!statusQuery.error} else={<Text style={{ color: colors.danger }}>{errText(statusQuery.error)}</Text>}>
          <If when={!statusQuery.isPending} else={<Spinner size={12} tint={colors.muted} />}>
            <Status
              label={`${zh() ? "状态" : "State"}: ${statusQuery.data?.state ?? "idle"}`}
              tone={statusQuery.data?.state === "running" ? "info" : statusQuery.data?.state === "delivery_failed" ? "danger" : "neutral"}
            />
          </If>
        </If>
      </Card>
      <Card title={zh() ? "工单统计" : "Tickets"} flush>
        <Row first><Text style={{ flex: 1 }}>{zh() ? "排队中" : "Queued"}</Text><Badge label={String(countsQuery.data?.queued ?? 0)} /></Row>
        <Row><Text style={{ flex: 1 }}>{zh() ? "运行中" : "Running"}</Text><Badge label={String(countsQuery.data?.running ?? 0)} tone="info" /></Row>
        <Row><Text style={{ flex: 1 }}>{zh() ? "待验收" : "Ready"}</Text><Badge label={String(countsQuery.data?.ready ?? 0)} tone="warn" /></Row>
        <Row><Text style={{ flex: 1 }}>{zh() ? "已完成" : "Done"}</Text><Badge label={String(countsQuery.data?.done ?? 0)} tone="up" /></Row>
      </Card>
      <Card title={zh() ? "待处理" : "Pending"} flush>
        <Row first><Text style={{ flex: 1 }}>{zh() ? "待回复提问" : "Asks"}</Text><Badge label={String(asks().length)} tone={asks().length > 0 ? "warn" : "neutral"} /></Row>
        <Row><Text style={{ flex: 1 }}>{zh() ? "待验收结果" : "Results"}</Text><Badge label={String(results().length)} tone={results().length > 0 ? "up" : "neutral"} /></Row>
      </Card>
    </Scroll>
  );
}

export function SupermeshTuiPanel(props: { ctx: Surface }) {
  return (
    <QueryClientProvider client={supermeshQueryClient}>
      <SupermeshTuiBody {...props} />
    </QueryClientProvider>
  );
}

export const supermeshTuiPlugin: TuiPluginAdapter = {
  meta: supermeshMeta,
  mountPoints: ["tui.side-panel"],
  tuiPanel: {
    id: "supermesh",
    render: (ctx) => <SupermeshTuiPanel ctx={ctx} />,
  },
};
