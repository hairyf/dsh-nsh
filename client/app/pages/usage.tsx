import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Button, Card, colors, RowLabel, Spinner, Stat } from "../../components/gallery-ui/index";
import { loadUsage, usageStatistics, type UsageRange, type UsageStatistics } from "../../shared/usage";
import { Choice } from "../features/providers/controls";
import { Tool } from "../features/sessions/controls";
import { UsageDetails, UsageDistribution } from "../features/usage/breakdown";
import { tokens, UsageCalendar, UsageTrend } from "../features/usage/charts";
import { Actions, Note, Page, type PageProps, translator } from "./layout";

export function UsagePage(p: PageProps) {
  const t = translator(p.store);
  const range = signal<UsageRange>("thisMonth");
  const options = (): { value: UsageRange; title: string }[] => [
    { value: "last24Hours", title: t("近 24 小时", "Last 24 hours") },
    { value: "today", title: t("今天", "Today") },
    { value: "thisWeek", title: t("本周", "This week") },
    { value: "thisMonth", title: t("本月", "This month") },
    { value: "lastSixMonths", title: t("近 6 个月", "Last 6 months") },
    { value: "all", title: t("全部", "All") },
  ];
  const stats = signal<UsageStatistics | null>(null);
  const loading = signal(false);
  const progress = signal("");
  const failed = signal(false);
  let generation = 0;
  cleanup(() => { generation++; });
  async function load() {
    const current = ++generation;
    const period = range();
    const cancelled = () => current !== generation;
    loading.set(true);
    failed.set(false);
    progress.set("");
    try {
      const data = await loadUsage(p.store, period, cancelled, (completed, total) => {
        if (!cancelled() && total > 0) progress.set(` ${completed}/${total}`);
      });
      if (!cancelled()) stats.set(usageStatistics(data, period));
    } catch {
      if (!cancelled()) failed.set(true);
    } finally {
      if (!cancelled()) loading.set(false);
    }
  }
  const scope = computed(() => p.store.engineReady() ? p.store.deviceScope() : null);
  effect(() => {
    const device = scope();
    range();
    untracked(() => {
      generation++;
      stats.set(null);
      failed.set(false);
      loading.set(false);
      if (device) void load();
    });
  });
  const changeRange = (value: string) => {
    const next = options().find(option => option.value === value);
    if (next) range.set(next.value);
  };
  const unreadable = () => stats()?.unreadableSessions ?? 0;
  const contentWidth = signal(0);
  const narrow = () => contentWidth() ? contentWidth() < 420 : p.compact;
  return <Page id="settings-usage" compact={p.compact} title={t("用量统计", "Usage statistics")} actions={
    <Actions>
      <Choice settings label={t("时间范围", "Time range")} items={options()} value={range()} change={changeRange} />
      <Tool testID="usage-reload" name="reload" label={t("刷新用量统计", "Refresh usage")} disabled={loading() || !scope()} onPress={() => void load()} />
    </Actions>
  }>
    <If when={!scope()}><Note text={t("连接设备后可查看用量统计。", "Connect to a device to see usage statistics.")} /></If>
    <If when={loading()}><Actions>
      <Spinner size={14} tint={colors.muted} />
      <Note text={t("正在读取用量统计…", "Loading usage…") + progress()} />
    </Actions></If>
    <If when={failed() || unreadable()}>
      <Actions>
        <Note error text={failed() ? t("无法读取用量统计", "Could not load usage") : t(`有 ${unreadable()} 个会话读取失败，统计可能不完整。`, `Usage may be incomplete. Failed to read ${unreadable()} sessions.`)} />
        <Button size="small" label={t("重试", "Retry")} disabled={loading()} onPress={() => void load()} />
      </Actions>
    </If>
    <If when={stats()}>{result => {
      const totals = () => result().totals;
      const all = () => range() === "all";
      const width = () => narrow() ? "50%" as const : "25%" as const;
      return <If when={totals().requests > 0} else={
        <If when={!unreadable()}><Card><View style={{ flexDirection: "row" }}>
          <RowLabel strong label={all() ? t("暂无调用数据", "No usage yet") : t("此时段暂无调用数据", "No usage in this period")}
            detail={all() ? t("开始与模型对话后，这里会展示模型调用统计。", "Start a conversation to see model usage here.") : t("可以切换时间范围查看其他记录。", "Choose another time range to see more records.")} />
        </View></Card></If>
      }>
        <Card>
          <View testID="usage-summary" onLayout={({ bounds }) => contentWidth.set(bounds.size.width)} style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Stat width={width()} label={t("Token 总量", "Total tokens")} value={tokens(totals().tokens)} />
            <Stat width={width()} label={t("输入 Token", "Input tokens")} value={tokens(totals().inputTokens)} />
            <Stat width={width()} label={t("输出 Token", "Output tokens")} value={tokens(totals().outputTokens)} />
            <Stat width={width()} label={t("请求数", "Requests")} value={String(totals().requests)} />
          </View>
          <If when={totals().failedRequests || totals().unknownRequests}>
            <Note text={t(`${totals().failedRequests} 次失败 · ${totals().unknownRequests} 次缺少用量数据`, `${totals().failedRequests} failed · ${totals().unknownRequests} missing usage`)} />
          </If>
          <If when={result().calendar} else={
            <If when={result().buckets.length}><UsageTrend buckets={result().buckets} hourly={result().granularity === "hour"} compact={narrow()} t={t} /></If>
          }>{calendar => <UsageCalendar activity={calendar()} t={t} />}</If>
        </Card>
        <If when={result().models.length || result().providers.length}><UsageDistribution stats={result()} compact={narrow()} t={t} /></If>
        <UsageDetails stats={result()} stacked={contentWidth() > 0 && contentWidth() < 300} t={t} />
      </If>;
    }}</If>
  </Page>;
}
