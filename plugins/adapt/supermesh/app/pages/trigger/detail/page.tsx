/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/detail/page.tsx */
import { openUrl, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import { ConfirmAction } from "../../../components/confirm-action";
import { Section } from "../../ticket/detail/components/section";
import { getApiSupermeshTopicDetail, postApiSupermeshThreadUnsubscribe } from "../../../apis";
import { CompactId } from "../../../components/compact-id";
import { Empty } from "../../../components/empty";
import { Button, colors, Press, smColor, Tag } from "../../../components/primitives";
import { CHANNELS, isChannelKind } from "../../../config/channels";
import { keys } from "../../../config/query-keys";
import { useDshContext } from "../../../hooks/use-dsh-context";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { sanitizeChatTitle } from "../../../utils/display";
import { formatTriggerThreadLabel, sourceHref, THREAD_KINDS, TRIAGE } from "../model";
import { AnswerBox } from "./components/answer-box";
import { Event } from "./components/event";

export function TriggerDetail() {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const { go, openTicket } = useActions();
  const id = () => useStore(state => state.trigger.selectedId);
  const focusTriggerId = () => useStore(state => state.trigger.focusTriggerId);

  const detail = createQuery(() => ({
    queryKey: keys.topicDetail(id() ?? ""),
    queryFn: () => getApiSupermeshTopicDetail({ id: id()! }),
    enabled: Boolean(id()),
    refetchInterval: 30_000,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  }));

  const events = () => detail.data ?? [];
  const client = useQueryClient();
  const target = signal<string | null>(null);
  const unsubscribe = createMutation(() => ({
    mutationFn: (threadId: string) => postApiSupermeshThreadUnsubscribe({ threadId }),
    onSuccess: () => target.set(null),
    onSettled: async () => {
      const stale = [keys.topic, keys.thread, keys.trigger, keys.ticket, keys.pending, keys.status];
      await Promise.all(stale.map((queryKey) => client.invalidateQueries({ queryKey })));
    },
  }));
  const back = () => (
    <View style={{ alignSelf: "flex-start" }}>
      <Button
        size="small"
        variant="ghost"
        icon="arrow-left"
        label={t("triggerBack")}
        onPress={() => go("trigger")}
      />
    </View>
  );

  const renderLink = (href: string, label: string) => (
    <Press group hoverStyle={{}} onPress={() => { void openUrl(href).catch(() => undefined); }}>
      <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor("blue"), numberOfLines: 1 }}>{label}</Text>
    </Press>
  );

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }} accessibilityLabel={t("triggerTopicDetail")}>
      {back()}
      <If when={!detail.error} else={
        <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
          {detail.error instanceof Error && detail.error.message ? detail.error.message : "话题详情加载失败，请重试。"}
        </Text>
      }>
        <If when={!detail.isLoading} else={
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>正在载入话题详情…</Text>
        }>
          <If when={events().length > 0} else={
            <Empty
              compact
              title={t("triggerTopicNotFound")}
              style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 20 }}
            />
          }>
            {(() => {
              const latest = () => events()[0]!;
              const href = () => sourceHref(latest().channel, latest().thread.url);
              const channel = () => {
                const ch = latest().channel;
                return isChannelKind(ch) ? t(CHANNELS[ch].label) : ch;
              };
              const threadLabel = () => formatTriggerThreadLabel(latest().thread, latest().channel, t);
              const threadTitle = () => sanitizeChatTitle(latest().thread.title, threadLabel().text);
              const tickets = () => [...new Set(events().flatMap(event => [...event.tickets]))];
              const isCompact = () => ctx.compact() || ctx.contentWidth() < 780;

              return (
                <>
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Text style={{ fontSize: 12, color: colors.faint }}>{channel()}</Text>
                      <If when={!!href()} else={
                        <Text style={{ fontSize: 12, color: colors.faint }}>{threadLabel().text}</Text>
                      }>
                        {renderLink(href()!, `${threadLabel().text} ↗`)}
                      </If>
                      <Tag tone="neutral">{t(THREAD_KINDS[latest().thread.kind])}</Tag>
                      <Tag tone="outline">{t(TRIAGE[latest().thread.triage])}</Tag>
                    </View>
                    <Text style={{ fontSize: 18, lineHeight: 26, fontWeight: "500", color: colors.text, userSelect: "text" }}>
                      {threadTitle()}
                    </Text>
                  </View>

                  <View style={{
                    flexDirection: isCompact() ? "column" : "row",
                    alignItems: "flex-start",
                    gap: 20,
                    minWidth: 0,
                  }}>
                    <View style={{ flex: isCompact() ? undefined : 1, width: isCompact() ? "100%" : undefined, minWidth: 0 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 16 }}>
                        <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("triggerTimeline")}</Text>
                        <Text style={{ fontSize: 12, color: colors.faint }}>
                          {`${t("triggerEventCount", { count: events().length })} · ${t("triggerNewestFirst")}`}
                        </Text>
                      </View>
                      <View style={{ paddingLeft: 6 }}>
                        <Each of={events()} key={e => e.id}>
                          {(event, idx) => (
                            <Event
                              event={event()}
                              focused={event().id === focusTriggerId()}
                              last={idx() === events().length - 1}
                            />
                          )}
                        </Each>
                      </View>
                    </View>

                    <View style={{
                      width: isCompact() ? "100%" : 250,
                      flexShrink: 0,
                      gap: 16,
                    }}>
                      <View style={{
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: 16,
                        gap: 12,
                      }}>
                        <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("triggerThread")}</Text>
                        <View style={{ gap: 12 }}>
                          <View style={{ gap: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.faint }}>{t("ticketProject")}</Text>
                            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.text }}>
                              {latest().thread.project ?? t("triggerNoProject")}
                            </Text>
                          </View>
                          <View style={{ gap: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.faint }}>{t("triggerThreadSource")}</Text>
                            <If when={!!href()} else={
                              <CompactId value={latest().thread.id} label={threadLabel().text} mono={false} copyable />
                            }>
                              {renderLink(href()!, threadLabel().text)}
                            </If>
                          </View>
                        </View>
                      </View>

                      <View style={{
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: 16,
                        gap: 12,
                      }}>
                        <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("triggerLinkedTasks")}</Text>
                        <If when={tickets().length > 0} else={
                          <Empty compact title={t("triggerNoTask")} />
                        }>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                            <Each of={tickets()} key={id => id}>
                              {ticket => (
                                <Button size="small" variant="secondary" label={ticket()} onPress={() => openTicket(ticket())} />
                              )}
                            </Each>
                          </View>
                        </If>
                      </View>

                      <Section title={t("triggerSubscriptions")}>
                        <Text class="text-xs text-muted-foreground">
                          {t(
                            tickets().length
                              ? "triggerUnsubscribeHint"
                              : "triggerSubscriptionsEmpty",
                          )}
                        </Text>
                        <If when={tickets().length > 0}>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={unsubscribe.isPending}
                            label={t("triggerUnsubscribeAll")}
                            onPress={() => {
                              unsubscribe.reset();
                              target.set(latest().thread.id);
                            }}
                          />
                        </If>
                        <If when={unsubscribe.data?.threadId === latest().thread.id}>
                          <Text class="text-xs" style={{ color: smColor("green") }}>
                            {unsubscribe.data?.removed
                              ? t("triggerUnsubscribeSuccess", { count: unsubscribe.data.removed })
                              : t("triggerUnsubscribeAlready")}
                          </Text>
                        </If>
                      </Section>
                      <ConfirmAction
                        open={target() === latest().thread.id}
                        danger
                        title={t("triggerUnsubscribeTitle")}
                        description={t("triggerUnsubscribeDescription")}
                        dismiss={t("unsubscribeDismiss")}
                        confirm={t(unsubscribe.isPending ? "unsubscribing" : "unsubscribeConfirm")}
                        pending={unsubscribe.isPending}
                        error={unsubscribe.error}
                        onClose={() => target.set(null)}
                        onConfirm={() => unsubscribe.mutate(target()!)}
                      />
                      <AnswerBox threadId={latest().thread.id} />

                      <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint }}>{t("triggerExternalText")}</Text>
                      <If when={!!href()}>
                        <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint }}>{t("triggerSampleLink")}</Text>
                      </If>
                    </View>
                  </View>
                </>
              );
            })()}
          </If>
        </If>
      </If>
    </View>
  );
}
