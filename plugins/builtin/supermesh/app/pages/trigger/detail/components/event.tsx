/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/detail/components/event.tsx */
import { openUrl, signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { postApiSupermeshTriggerReevaluate } from "../../../../apis";
import { ConfirmAction } from "../../../../components/confirm-action";
import { keys } from "../../../../config/query-keys";
import { CompactId } from "../../../../components/compact-id";
import { Button, colors, Icon, Press, smColor, SmMarkdown, type SmTone, Tag } from "../../../../components/primitives";
import { useActions } from "../../../../hooks/use-store";
import { useTranslation } from "../../../../hooks/use-translation";
import { formatActorDisplay, formatDeliveryError, sanitizeChatText, sanitizeChatTitle } from "../../../../utils/display";
import {
  type EventRecord,
  formatTriggerEventRef,
  formatTriggerThreadLabel,
  KINDS,
  OUTCOMES,
  sourceHref,
  STAGES,
  STATUSES,
  THREAD_KINDS,
} from "../../model";

const TARGETS = {
  reception: "graphReception",
  orchestrator: "graphOrchestrator",
  manager: "triggerManagerAgent",
  worker: "triggerWorkerAgent",
  user: "triggerUser",
} as const;

function stageTone(stage: string): SmTone {
  if (stage === "handback" || stage === "reassess")
    return "warn";
  if (stage === "attach" || stage === "ticket")
    return "success";
  if (stage === "evaluation" || stage === "delivery")
    return "info";
  return "neutral";
}

export function Event(props: { event: EventRecord; focused?: boolean; last?: boolean }) {
  const { t } = useTranslation();
  const { openThread, openTicket } = useActions();
  const expanded = signal(false);
  const contextsOpen = signal(false);

  const event = () => props.event;
  const client = useQueryClient();
  const confirming = signal(false);
  const reevaluate = createMutation(() => ({
    mutationFn: () => postApiSupermeshTriggerReevaluate({ triggerId: event().id }),
    onSuccess: () => confirming.set(false),
    onSettled: async () => {
      await Promise.all(
        [keys.topic, keys.trigger, keys.ticket].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
    },
  }));
  const receipt = () => {
    const result = reevaluate.data;
    if (!result) return "";
    if (result.already) return t("triggerReevaluateAlready");
    if (result.queued) return t("triggerReevaluateQueued");
    return t(
      result.outcome === "rejected" ? "triggerReevaluateRejected" : "triggerReevaluateSkipped",
      { reason: result.reason ?? "" },
    );
  };
  const href = () => sourceHref(event().channel, event().url);
  const actorLabel = () => formatActorDisplay(event().actor);
  const bodyText = () => (event().text ? sanitizeChatText(event().text) : "");
  const refDisplay = () => (event().ref ? formatTriggerEventRef(event().ref!, t) : null);
  const dispositions = () => event().dispositions ?? [];

  const noDeliveryReason = () => {
    const list = dispositions();
    const admission = list.filter(item => item.stage === "admission").at(-1);
    const evaluation = list.filter(item => item.stage === "evaluation").at(-1);
    if (admission && admission.outcome !== "admitted") return admission.reason;
    if (evaluation?.outcome === "skipped") return evaluation.reason;
    return null;
  };

  const outcomeLabel = (stage: string, outcome: string): string | null => {
    if (stage === "admission")
      return t(outcome === "admitted" ? "triggerOutcomePassed" : "triggerOutcomeBlocked");
    const key = OUTCOMES[outcome];
    return key ? t(key) : null;
  };

  return (
    <View style={{
      minWidth: 0,
      borderLeftWidth: 1,
      borderLeftColor: colors.line,
      paddingLeft: 20,
      paddingBottom: props.last ? 0 : 24,
    }}>
      <View style={{
        minWidth: 0,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: props.focused ? smColor("blue") : colors.border,
        backgroundColor: colors.surface,
        padding: 16,
        gap: 12,
      }}>
        {/* Header */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: smColor("blue"), flexShrink: 0 }} />
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>{actorLabel()}</Text>
            <Tag tone="neutral">{t(KINDS[event().kind])}</Tag>
            <If when={event().mentioned}>
              <Tag tone="info">{t("triggerMentioned")}</Tag>
            </If>
            <If when={!event().human}>
              <Text style={{ fontSize: 12, color: colors.faint }}>{t("triggerAutomated")}</Text>
            </If>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <If when={event().canReevaluate}>
              <Button
                size="small"
                variant="secondary"
                label={t("triggerReevaluate")}
                disabled={reevaluate.isPending}
                onPress={() => {
                  reevaluate.reset();
                  confirming.set(true);
                }}
              />
            </If>
            <If when={!!bodyText()}>
              <Button
                size="small"
                variant="ghost"
                icon={expanded() ? "chevron-up" : "chevron-down"}
                label={t(expanded() ? "triggerCollapseBody" : "triggerExpandBody")}
                onPress={() => expanded.update(v => !v)}
              />
            </If>
            <If when={!!href()}>
              <Press group hoverStyle={{}} onPress={() => { void openUrl(href()!).catch(() => undefined); }}>
                <Text class="group-hover:underline" style={{ fontSize: 11, color: smColor("blue") }}>
                  {`${t(event().kind === "comment" ? "triggerOpenComment" : "triggerOpenEvent")} ↗`}
                </Text>
              </Press>
            </If>
            <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
              {`${event().at.slice(0, 10)} · ${event().at.slice(11, 16)}`}
            </Text>
          </View>
        </View>

        {/* Body markdown */}
        <If when={!!bodyText() && expanded()}>
          <View style={{ minWidth: 0 }}>
            <SmMarkdown text={bodyText()} />
          </View>
        </If>

        {/* Related contexts */}
        <If when={!!event().contexts?.length}>
          <View
            style={{
              minWidth: 0,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.raised,
              paddingHorizontal: 12,
              paddingVertical: 8,
              gap: 8,
            }}
          >
            <Press
              onPress={() => contextsOpen.update(v => !v)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                {t("triggerRelatedContexts", { count: event().contexts!.length })}
              </Text>
              <Text style={{ fontSize: 11, color: colors.faint, flex: 1, numberOfLines: 1 }}>{t("contextOnlyHint")}</Text>
              <Icon name={contextsOpen() ? "chevron-up" : "chevron-down"} size={12} tint={colors.faint} />
            </Press>

            <If when={contextsOpen()}>
              <View style={{ gap: 8 }}>
                <Each of={[...(event().contexts ?? [])]} key={c => c.thread.id}>
                  {context => {
                    const ctxHref = () => sourceHref(context().thread.channel, context().thread.url);
                    const ctxLabel = () => formatTriggerThreadLabel(context().thread, context().thread.channel, t);
                    const ctxTitle = () => sanitizeChatTitle(context().thread.title, ctxLabel().text);
                    return (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <Tag tone="outline">{t(THREAD_KINDS[context().thread.kind])}</Tag>
                        <Press group hoverStyle={{}} onPress={() => openThread(context().thread.id)} style={{ flexShrink: 1 }}>
                          <Text class="group-hover:underline" style={{ fontSize: 12, color: colors.text, numberOfLines: 2 }}>{ctxTitle()}</Text>
                        </Press>
                        <Text style={{ fontSize: 11, color: colors.faint }}>{ctxLabel().text}</Text>
                        <If when={!!ctxHref()}>
                          <Press group hoverStyle={{}}
                            onPress={() => { void openUrl(ctxHref()!).catch(() => undefined); }}
                            style={{ marginLeft: "auto" }}
                          >
                            <Text class="group-hover:underline" style={{ fontSize: 11, color: smColor("blue") }}>{`${t("contextOpenSource")} ↗`}</Text>
                          </Press>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </If>

        {/* Deliveries */}
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, gap: 8 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t("triggerDelivery")}</Text>
          <If when={event().deliveries.length > 0} else={
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
              {noDeliveryReason() ?? t(event().skipped === "ignored" ? "triggerSkipIgnored" : event().skipped === "not-mentioned" ? "triggerSkipMention" : "triggerNoDelivery")}
            </Text>
          }>
            <View style={{ gap: 8 }}>
              <Each of={[...event().deliveries]} key={(d, idx) => `${d.target}-${d.project ?? idx}`}>
                {delivery => (
                  <View style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Text style={{ fontSize: 12, color: colors.text }}>{t(TARGETS[delivery().target])}</Text>
                      <If when={!!delivery().ticketId}>
                        <Press group hoverStyle={{}} onPress={() => openTicket(delivery().ticketId!)}>
                          <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor("blue") }}>{delivery().ticketId!}</Text>
                        </Press>
                      </If>
                      <If when={!!delivery().project}>
                        <Text style={{ fontSize: 12, color: colors.faint }}>{delivery().project!}</Text>
                      </If>
                      <Tag tone={STATUSES[delivery().status].tone}>{t(STATUSES[delivery().status].label)}</Tag>
                    </View>
                    <If when={delivery().status === "pending"}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {t(delivery().read ? "triggerReadPending" : "triggerQueued")}
                      </Text>
                    </If>
                    <If when={!!delivery().error}>
                      <Text style={{ fontSize: 11, color: smColor("red") }}>
                        {`${formatDeliveryError(delivery().error) ?? t("overviewDeliveryFailed")} · ${t("triggerAttempts", { count: delivery().attempts ?? 0 })}`}
                      </Text>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>

        {/* Dispositions */}
        <If when={dispositions().length > 0}>
          <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, gap: 8 }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("triggerDisposition")}</Text>
            <View style={{ gap: 6 }}>
              <Each of={[...dispositions()]} key={(item, idx) => item.id ?? `${item.stage}-${item.at}-${idx}`}>
                {item => {
                  const outcome = () => outcomeLabel(item().stage, item().outcome);
                  return (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Tag tone={stageTone(item().stage)}>{t(STAGES[item().stage] ?? "triggerStageOther")}</Tag>
                      <If when={!!outcome()}>
                        <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text }}>{outcome()!}</Text>
                      </If>
                      <If when={!!item().ticketId}>
                        <Press group hoverStyle={{}} onPress={() => openTicket(item().ticketId!)}>
                          <Text class="group-hover:underline" style={{ fontSize: 11, color: smColor("blue") }}>{item().ticketId!}</Text>
                        </Press>
                      </If>
                      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.muted, flex: 1, minWidth: 80 }}>{item().reason}</Text>
                      <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>{item().at.slice(11, 16)}</Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        {/* Event Ref */}
        <If when={!!refDisplay() && !!event().ref}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>{`${t("triggerRef")}:`}</Text>
            <CompactId
              value={event().ref!}
              label={refDisplay()!.text}
              mono={event().ref !== "passive_batch"}
              copyable={refDisplay()!.isEllipsized}
            />
          </View>
        </If>
        <If when={!!receipt()}>
          <Text class="text-xs" style={{ color: smColor("green") }}>
            {receipt()}
          </Text>
        </If>
        <ConfirmAction
          open={confirming()}
          title={t("triggerReevaluateTitle")}
          description={t("triggerReevaluateDescription")}
          dismiss={t("triggerReevaluateDismiss")}
          confirm={t(reevaluate.isPending ? "triggerReevaluating" : "triggerReevaluateConfirm")}
          pending={reevaluate.isPending}
          error={reevaluate.error}
          onClose={() => confirming.set(false)}
          onConfirm={() => reevaluate.mutate()}
        />
      </View>
    </View>
  );
}
