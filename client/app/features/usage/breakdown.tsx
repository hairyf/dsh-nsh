import { computed, linkedSignal, platform, signal, View } from "nsh";
import { Button, Card, Meter, plainRow, RowLabel, Segmented } from "../../../components/gallery-ui/index";
import { usageCacheHitRate, type UsageEntry, type UsageStatistics } from "../../../shared/usage";
import { Actions, Entry, Field, Note, SettingsRow, type translator } from "../../pages/layout";
import { bucketLabel, tokens } from "./charts";

type Translate = ReturnType<typeof translator>;
interface UsageProps {
  stats: UsageStatistics;
  t: Translate;
}

function metrics(entry: UsageEntry, t: Translate) {
  const requests = t(`${entry.requests} 次请求`, entry.requests === 1 ? "1 request" : `${entry.requests} requests`);
  const amount = tokens(entry.tokens);
  const label = t(`${requests} · ${amount} Token`, `${requests} · ${amount} tokens`);
  if (entry.cacheHitRate === null) return label;
  const rate = (entry.cacheHitRate * 100).toFixed(0);
  return label + t(` · 缓存 ${rate}%`, ` · Cache ${rate}%`);
}

export function UsageDistribution(p: UsageProps & { compact: boolean }) {
  const t = p.t;
  const distribution = signal<"models" | "providers">("models");
  const query = signal("");
  const expanded = signal(false);
  const filter = (value: string) => { query.set(value); expanded.set(false); };
  const title = (entry: UsageEntry) => [entry.name || t("未知", "Unknown"), entry.providerName].filter(Boolean).join(" · ");
  const matches = computed(() => {
    const search = query().trim().toLowerCase();
    const entries = p.stats[distribution()];
    return search ? entries.filter(entry => title(entry).toLowerCase().includes(search)) : entries;
  });
  const visible = computed(() => expanded() ? matches() : matches().slice(0, 5));
  const peak = computed(() => visible().reduce((max, entry) => Math.max(max, entry.tokens), 0));
  const showFilter = () => matches().length > 5 || !!query();
  return <Card flush title={t("用量分布", "Distribution")} right={
    <View style={{ width: platform.desktop ? undefined : 180 }}>
      <Segmented size="small" options={[
        { value: "models", label: t("按模型", "By model") },
        { value: "providers", label: t("按提供商", "By provider") },
      ]} value={distribution()} onChange={value => { distribution.set(value); filter(""); }} />
    </View>
  }>
    <If when={showFilter()}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
        <Field value={query()} change={filter} hint={t("搜索模型或提供商", "Search models or providers")} testID="usage-entry-filter" />
      </View>
    </If>
    <If when={!matches().length}><View style={{ padding: 16 }}><Note text={t("没有匹配该筛选条件的记录。", "No matching entries.")} /></View></If>
    <Each of={visible()} key={entry => entry.key}>{(entry, index) =>
      <View style={{ ...plainRow({ first: index() === 0 && !showFilter() }), flexDirection: "column", alignItems: "stretch", paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <RowLabel label={title(entry())} detail={p.compact ? metrics(entry(), t) : undefined} />
          <If when={!p.compact}><Note text={metrics(entry(), t)} /></If>
        </View>
        <Meter tone="info" value={peak() ? entry().tokens / peak() : 0} />
      </View>
    }</Each>
    <If when={matches().length > 5}>
      <View style={{ padding: 10, alignItems: "flex-end" }}>
        <Button testID="usage-distribution-expand" variant="ghost" size="small" onPress={() => expanded.set(!expanded())}
          label={expanded() ? t("收起", "Show less") : t(`显示全部 ${matches().length} 项`, `Show all ${matches().length}`)} />
      </View>
    </If>
  </Card>;
}

export function UsageDetails(p: UsageProps & { stacked: boolean }) {
  const t = p.t;
  const open = signal(false);
  const page = linkedSignal<number>(() => { void p.stats.buckets; return 0; });
  const pageSize = 31;
  const buckets = () => p.stats.buckets;
  const hourly = () => p.stats.granularity === "hour";
  const visible = computed(() => {
    const end = Math.max(0, buckets().length - page() * pageSize);
    return buckets().slice(Math.max(0, end - pageSize), end);
  });
  const totals = () => p.stats.totals;
  const rate = () => {
    const ratio = usageCacheHitRate(totals());
    return ratio === null ? "" : (ratio * 100).toFixed(1) + "%";
  };
  const unavailable = () => t("未提供", "Unavailable");
  const cacheTokens = (amount: number) => !rate() && !amount ? unavailable() : tokens(amount);
  const cacheLabel = () => t("缓存命中率", "Cache hit rate");
  const summary = () => cacheLabel() + " " + rate();
  return <>
    <Card flush>
      <Entry icon="chart" testID="usage-details-toggle" title={t("用量明细", "Usage details")} expanded={open()} onPress={() => open.set(!open())}
        detail={p.stacked && rate() ? summary() : undefined}
        trailing={<If when={!p.stacked && rate()}><Note text={summary()} /></If>} />
    </Card>
    <If when={open()}>
      <Card flush title={t("缓存", "Cache")}>
        <SettingsRow first label={cacheLabel()} detail={t("缓存读取 Token 已包含在输入 Token 中。命中率仅按报告缓存数据的请求计算。", "Input includes cache reads. Only requests reporting cache usage count toward the hit rate.")}>
          <Note text={rate() || unavailable()} />
        </SettingsRow>
        <SettingsRow inline label={t("缓存命中 Token", "Cached tokens")}><Note text={cacheTokens(totals().cachedTokens)} /></SettingsRow>
        <SettingsRow inline label={t("缓存写入 Token", "Cache write tokens")}><Note text={cacheTokens(totals().cacheWriteTokens)} /></SettingsRow>
      </Card>
      <If when={p.stats.endpoints.length}>
        <Card flush title={t("按接口", "By endpoint")}>
          <Each of={p.stats.endpoints} key={entry => entry.key}>{(entry, index) =>
            <SettingsRow first={!index()} label={[entry().name || t("未知", "Unknown"), entry().modelName, entry().providerName].filter(Boolean).join(" · ")}>
              <Note text={metrics(entry(), t)} />
            </SettingsRow>
          }</Each>
        </Card>
      </If>
      <If when={buckets().length}>
        <Card flush title={hourly() ? t("按小时", "By hour") : t("按天", "By day")}>
          <If when={buckets().length > pageSize}>
            <View style={{ padding: 10 }}><Actions>
              <Button size="small" variant="ghost" testID="usage-buckets-older" label={t("更早记录", "Older")} disabled={(page() + 1) * pageSize >= buckets().length} onPress={() => page.set(page() + 1)} />
              <Button size="small" variant="ghost" testID="usage-buckets-newer" label={t("更晚记录", "Newer")} disabled={!page()} onPress={() => page.set(page() - 1)} />
            </Actions></View>
          </If>
          <Each of={visible()} key={row => row.bucket}>{(row, index) => {
            const cached = () => !rate() && !row().cachedTokens ? "—" : tokens(row().cachedTokens);
            return <View style={{ ...plainRow({ first: !index() }), paddingHorizontal: 16 }}>
              <RowLabel strong label={bucketLabel(row().bucket, hourly(), t)} detail={[
                t("输入", "Input") + " " + tokens(row().inputTokens), t("输出", "Output") + " " + tokens(row().outputTokens), t("缓存", "Cache") + " " + cached(),
              ].join(" · ")} />
            </View>;
          }}</Each>
        </Card>
      </If>
    </If>
  </>;
}
