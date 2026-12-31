/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/blocked-card.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import { getApiSupermeshDeliveryBlocked, postApiSupermeshDeliveryAck } from "../../../apis";
import type { GetApiSupermeshDeliveryBlockedResponse } from "../../../apis/index.type";
import { Button, colors, keys, Press, smColor, Tag } from "../../../components/primitives";
import { useActions } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { formatDeliveryError, formatDeliveryTarget, isBlockedDelivery, isDeliveryRetrying } from "../../../utils/display";

type Delivery = GetApiSupermeshDeliveryBlockedResponse[number];

interface BlockedGroup {
  key: string;
  triggerId?: string;
  threadId?: string;
  thread: Delivery["thread"];
  title: string;
  at: string;
  targets: Delivery[];
}

const TARGET_LABELS = {
  reception: "graphReception",
  orchestrator: "graphOrchestrator",
  manager: "triggerManagerAgent",
  user: "triggerUser",
} as const;

function retryTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function groupBlocked(rows: readonly Delivery[], fallbackTitle: string): BlockedGroup[] {
  const groups = new Map<string, Delivery[]>();
  for (const row of rows) {
    if (!isBlockedDelivery(row)) continue;
    const key = row.triggerId ?? row.threadId ?? row.id;
    const current = groups.get(key);
    if (current) current.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.entries()].map(([key, targets]) => {
    const head = targets[0]!;
    const thread = head.thread;
    return {
      key,
      triggerId: head.triggerId ?? undefined,
      threadId: head.threadId ?? thread?.id ?? undefined,
      thread,
      title: thread?.title || fallbackTitle,
      at: head.createdAt,
      targets,
    };
  }).sort((left, right) => right.at.localeCompare(left.at));
}

export function BlockedCard() {
  const { t } = useTranslation();
  const { openTriggerDelivery } = useActions();
  const client = useQueryClient();
  const expanded = signal<string | null>(null);

  const delivery = createQuery(() => ({
    queryKey: keys.deliveryBlocked,
    queryFn: () => getApiSupermeshDeliveryBlocked(),
    refetchInterval: 15_000,
  }));

  const acknowledge = createMutation(() => ({
    mutationFn: (ids: string[]) => postApiSupermeshDeliveryAck({ ids }),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.delivery }),
      client.invalidateQueries({ queryKey: keys.status }),
      client.invalidateQueries({ queryKey: keys.trigger }),
    ]),
  }));

  const groups = () => groupBlocked(delivery.data ?? [], t("overviewDeliveryFallback"));

  const openDelivery = (group: BlockedGroup): void => {
    if (!group.threadId || !group.triggerId) return;
    const ids = group.targets.map(item => item.id);
    const navigate = (): void => openTriggerDelivery(group.threadId!, group.triggerId!);
    if (!ids.length) {
      navigate();
      return;
    }
    acknowledge.mutate(ids, { onSuccess: navigate });
  };

  return (
    <If
      when={!delivery.error}
      else={
        <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
          {delivery.error instanceof Error ? delivery.error.message : t("overviewDeliveryFailed")}
        </Text>
      }
    >
      <If when={groups().length > 0}>
        <View
          accessibilityLabel={t("overviewDeliveryTitle")}
          style={{
            overflow: "hidden",
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              paddingHorizontal: 20,
              paddingVertical: 10,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
              {t("overviewDeliveryTitle")}
            </Text>
            <Text style={{ fontSize: 12, color: colors.faint }}>
              {t("overviewDeliveryHint")}
            </Text>
          </View>

          <View style={{ padding: 20, gap: 8 }}>
            <If when={!!acknowledge.error}>
              <Text style={{ fontSize: 12, color: smColor("red") }}>
                {acknowledge.error instanceof Error ? acknowledge.error.message : String(acknowledge.error)}
              </Text>
            </If>
            <Each of={groups()} key={g => g.key}>
              {group => {
                const target = () => group().thread ? formatDeliveryTarget(group().thread!) : undefined;
                const first = () => group().targets[0]!;
                const retrying = () => group().targets.some(item => isDeliveryRetrying(item));
                const nextRetryAt = () => group().targets
                  .map(item => item.nextRetryAt)
                  .filter((value): value is string => Boolean(value))
                  .sort()[0] ?? null;
                const nextStep = () => retrying()
                  ? t("overviewDeliveryRetrying", { time: retryTime(nextRetryAt()) })
                  : t("overviewDeliveryExhausted");
                const canOpen = () => Boolean(group().threadId && group().triggerId);
                const isExpanded = () => expanded() === group().key;

                return (
                  <View
                    style={{
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.border,
                      paddingHorizontal: 14,
                      paddingVertical: 10,
                      gap: 4,
                    }}
                  >
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <If
                        when={canOpen()}
                        else={
                          <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                            {group().title}
                          </Text>
                        }
                      >
                        <Press
                          disabled={acknowledge.isPending}
                          onPress={() => openDelivery(group())}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                            {group().title}
                          </Text>
                        </Press>
                      </If>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
                        <If when={group().targets.length > 1}>
                          <Tag tone="danger">{t("overviewDeliveryTargetCount", { count: group().targets.length })}</Tag>
                          <Button
                            size="small"
                            variant="ghost"
                            icon={isExpanded() ? "chevron-up" : "chevron-down"}
                            label={t(isExpanded() ? "triggerCollapseBody" : "triggerExpandBody")}
                            onPress={() => expanded.set(isExpanded() ? null : group().key)}
                          />
                        </If>
                        <If when={canOpen()}>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={acknowledge.isPending}
                            label={t("overviewDeliveryOpen")}
                            onPress={() => openDelivery(group())}
                          />
                        </If>
                      </View>
                    </View>

                    <If when={!!target()}>
                      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                        {target()!}
                      </Text>
                    </If>

                    <If
                      when={isExpanded()}
                      else={
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
                          <Text style={{ flex: 1, minWidth: 0, fontSize: 11, lineHeight: 16, color: smColor("red") }}>
                            {formatDeliveryError(first().deliveryError) ?? t("overviewDeliveryFailed")}
                          </Text>
                          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"], flexShrink: 0 }}>
                            {t("triggerAttempts", { count: first().deliveryAttempts })}
                          </Text>
                        </View>
                      }
                    >
                      <View style={{ gap: 6, marginTop: 4 }}>
                        <Each of={group().targets} key={item => item.id}>
                          {item => (
                            <View style={{ gap: 2 }}>
                              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                                <Tag tone="danger">{t(TARGET_LABELS[item().type])}</Tag>
                                <Text style={{ flex: 1, minWidth: 0, fontSize: 11, lineHeight: 16, color: smColor("red") }}>
                                  {formatDeliveryError(item().deliveryError) ?? t("overviewDeliveryFailed")}
                                </Text>
                                <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                                  {t("triggerAttempts", { count: item().deliveryAttempts })}
                                </Text>
                              </View>
                              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                                {isDeliveryRetrying(item())
                                  ? t("overviewDeliveryRetrying", { time: retryTime(item().nextRetryAt) })
                                  : t("overviewDeliveryExhausted")}
                              </Text>
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>

                    <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                      {nextStep()}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>
    </If>
  );
}
