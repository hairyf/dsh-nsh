import { createQuery, QueryClientProvider } from "nsh-query";
import { bindSurface, Line, Press, Section, type Surface } from "../../../../client/tui/side-panel/surface";
import type { TuiPluginAdapter } from "../../../../client/inject/tui-types";
import {
  api,
  asArray,
  errText,
  queryKeys,
  supermeshQueryClient,
  type SmPending,
  type SmStatus,
  type SmTicketCounts,
} from "../shared/api";
import { supermeshMeta } from "../meta";

function SupermeshTuiBody(props: { ctx: Surface }) {
  const { store, t } = props.ctx;
  const statusQuery = createQuery<SmStatus>(() => ({
    queryKey: [...queryKeys.status, store.deviceScope(), store.runtime().dshPid],
    queryFn: () => api.getStatus(store),
    refetchInterval: 10_000,
  }));
  const countsQuery = createQuery<SmTicketCounts>(() => ({
    queryKey: [...queryKeys.ticketCount, store.deviceScope(), store.runtime().dshPid],
    queryFn: () => api.getTicketCounts(store),
    refetchInterval: 15_000,
  }));
  const pendingQuery = createQuery<SmPending>(() => ({
    queryKey: [...queryKeys.pending, store.deviceScope(), store.runtime().dshPid],
    queryFn: () => api.getPending(store),
    refetchInterval: 15_000,
  }));
  const refresh = () => {
    void statusQuery.refetch();
    void countsQuery.refetch();
    void pendingQuery.refetch();
  };
  const hint = () => t("r refresh", "r 刷新");
  bindSurface(props.ctx, hint, key => {
    if (key !== "r") return false;
    refresh();
    return true;
  });
  const message = (query: { error: unknown; isPending: boolean }) =>
    query.isPending ? t("Loading…", "加载中…") : query.error ? errText(query.error) : "";
  return <>
    <Press ctx={props.ctx} testID="supermesh-refresh" text={hint()} run={refresh} />
    <Line wrap text={message(statusQuery) || t("State: ", "状态：") + (statusQuery.data?.state ?? "—")} />
    <Section ctx={props.ctx} title={t("Tickets", "工单统计")} />
    <If when={!message(countsQuery)} else={<Line wrap text={message(countsQuery)} />}>
      <Line text={t("Queued: ", "排队中：") + (countsQuery.data?.queued ?? "—")} />
      <Line text={t("Running: ", "运行中：") + (countsQuery.data?.running ?? "—")} />
      <Line text={t("Ready: ", "待验收：") + (countsQuery.data?.ready ?? "—")} />
      <Line text={t("Done: ", "已完成：") + (countsQuery.data?.done ?? "—")} />
    </If>
    <Section ctx={props.ctx} title={t("Pending", "待处理")} />
    <If when={!message(pendingQuery)} else={<Line wrap text={message(pendingQuery)} />}>
      <Line text={t("Asks: ", "待回复提问：") + asArray(pendingQuery.data?.pendingAsks).length} />
      <Line text={t("Results: ", "待验收结果：") + asArray(pendingQuery.data?.readyResults).length} />
    </If>
  </>;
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
  panelSlot: {
    id: "plugin:supermesh", num: "10", short: "supermesh", label: supermeshMeta.title.en,
    labels: [supermeshMeta.title.en, supermeshMeta.title.zh], commands: [],
    attachmentWarning: ["", ""],
    create: () => ({
      pending: () => false,
      submit: () => {},
      render: ctx => <SupermeshTuiPanel ctx={ctx} />,
    }),
  },
};
