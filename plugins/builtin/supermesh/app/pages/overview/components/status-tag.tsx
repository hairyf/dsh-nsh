/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/status-tag.tsx */
import { View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshStatus } from "../../../apis";
import { keys, Tag } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";

export function StatusTag() {
  const { t } = useTranslation();
  const query = createQuery(() => ({
    queryKey: keys.status,
    queryFn: () => getApiSupermeshStatus(),
    refetchInterval: 10_000,
  }));

  const label = () => {
    const state = query.data?.state;
    if (query.isLoading) return t("graphLoading");
    if (state === "running") return t("graphRunning");
    if (state === "queued") return t("graphQueued");
    if (state === "delivery_failed") return t("graphDeliveryFailed");
    return t("graphIdle");
  };

  return (
    <If
      when={!query.error}
      else={
        <View accessibilityLabel={query.error instanceof Error ? query.error.message : t("graphUnavailable")}>
          <Tag tone="danger">{t("graphUnavailable")}</Tag>
        </View>
      }
    >
      <View accessibilityLabel={query.data?.reason ?? label()}>
        <Tag tone={query.data?.state === "delivery_failed" ? "danger" : "quiet"}>
          {label()}
        </Tag>
      </View>
    </If>
  );
}
