/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/page.tsx */
import { effect, signal, Text, View } from "nsh";
import { createQuery, keepPreviousData } from "nsh-query";
import { getApiSupermeshTopic } from "../../apis";
import { Empty } from "../../components/empty";
import { ActivityIcon } from "../../components/icons";
import { Pagination } from "../../components/pagination";
import { Button, colors, smColor } from "../../components/primitives";
import { keys } from "../../config/query-keys";
import { useDebouncedValue } from "../../hooks/use-debounced-value";
import { useActions, useStore } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import { Filters } from "./components/filters";
import { Row } from "./components/row";
import { Summary } from "./components/summary";

export const TRIGGER_PAGE_SIZE = 5;

export function Trigger() {
  const { t } = useTranslation();
  const filters = () => useStore(state => state.trigger.filters);
  const { resetTriggerFilters } = useActions();
  const debouncedQuery = useDebouncedValue(() => filters().query.trim());
  const page = signal(1);

  effect(() => {
    void debouncedQuery();
    void filters().channel;
    void filters().status;
    void filters().kind;
    void filters().mentionedOnly;
    page.set(1);
  });

  const countFilters = () => ({
    query: debouncedQuery() || undefined,
    channel: filters().channel === "all" ? undefined : filters().channel,
    kind: filters().kind === "all" ? undefined : filters().kind,
    mentionedOnly: filters().mentionedOnly ? "true" : undefined,
  });

  const queryFilters = () => ({
    ...countFilters(),
    status: filters().status === "all" ? undefined : filters().status,
  });

  const topic = createQuery(() => {
    const q = queryFilters();
    const p = page();
    const params = Object.fromEntries(Object.entries(q).filter(([, value]) => value !== undefined));
    return {
      queryKey: keys.topicPage(p, TRIGGER_PAGE_SIZE, q),
      queryFn: () => getApiSupermeshTopic({ ...params, page: String(p), pageSize: String(TRIGGER_PAGE_SIZE) }),
      refetchInterval: 30_000,
      placeholderData: keepPreviousData,
    };
  });

  const records = () => topic.data?.data ?? [];
  const total = () => topic.data?.total ?? 0;
  const pageCount = () => Math.max(1, Math.ceil(total() / TRIGGER_PAGE_SIZE));
  const current = () => Math.min(page(), pageCount());

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }} accessibilityLabel={t("tabTriggers")}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 16, lineHeight: 24, fontWeight: "500", color: colors.text }}>{t("triggerTitle")}</Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("triggerDescription")}</Text>
      </View>

      <Summary filters={countFilters()} />

      <View style={{ gap: 12 }}>
        <Filters />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ fontSize: 12, color: colors.faint }}>
            {t("triggerResultCount", { count: records().length, total: total() })}
          </Text>
        </View>

        <View style={{
          overflow: "hidden",
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
        }}>
          <If when={!topic.error} else={
            <Text style={{ paddingHorizontal: 16, paddingVertical: 24, fontSize: 12, color: smColor("red") }}>
              {topic.error instanceof Error && topic.error.message ? topic.error.message : "触发记录加载失败，请重试。"}
            </Text>
          }>
            <If when={!topic.isLoading} else={
              <Text style={{ paddingHorizontal: 16, paddingVertical: 24, fontSize: 12, lineHeight: 18, color: colors.muted }}>
                正在载入触发记录…
              </Text>
            }>
              <If when={total() > 0} else={
                <Empty
                  style={{ minHeight: 0, gap: 12, paddingVertical: 24 }}
                  title={t("triggerEmpty")}
                  description={t("triggerEmptyDescription")}
                  icon={<ActivityIcon width={24} height={24} />}
                >
                  <Button size="small" variant="secondary" label={t("triggerReset")} onPress={resetTriggerFilters} />
                </Empty>
              }>
                <Each of={records()} key={item => item.latest.thread.id}>
                  {(item, idx) => <Row topic={item()} first={idx() === 0} />}
                </Each>
              </If>
            </If>
          </If>
        </View>

        <If when={!topic.error && !topic.isLoading && total() > 0}>
          <Pagination page={current()} pageCount={pageCount()} onChange={next => page.set(next)} />
        </If>

        <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint }}>{t("triggerPreviewNotice")}</Text>
      </View>
    </View>
  );
}
