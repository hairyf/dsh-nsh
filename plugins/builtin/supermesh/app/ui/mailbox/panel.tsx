/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/ui/mailbox/panel.tsx */
import { openUrl, Scroll, signal, Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshSessionIdMailbox, getApiSupermeshSessionRole } from "../../apis";
import { FollowupStateText } from "../../components/followup";
import { colors, Icon, Press, smColor } from "../../components/primitives";
import { keys } from "../../config/query-keys";
import { useTranslation } from "../../hooks/use-translation";
import { formatTriggerThreadLabel, sourceHref, THREAD_KINDS } from "../../pages/trigger/model";
import {
  formatDeliveryError,
  formatMailboxTitle,
  isDeliveryFailed,
  isDeliveryRetrying,
  sanitizeChatTitle,
} from "../../utils/display";

function retryTime(value: string | null): string {
  if (!value)
    return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function Panel(props: { sessionId: string }) {
  const { t } = useTranslation();
  const collapsed = signal(true);
  const openContexts = signal<Record<string, boolean>>({});

  const roles = createQuery(() => ({
    queryKey: keys.sessionRole,
    queryFn: () => getApiSupermeshSessionRole(),
  }));

  const managed = () => roles.data?.sessions.some(session => session.sessionId === props.sessionId) === true;

  const mailboxQuery = createQuery(() => ({
    queryKey: keys.sessionMailbox(props.sessionId),
    queryFn: () => getApiSupermeshSessionIdMailbox({ id: props.sessionId }),
    enabled: managed(),
    staleTime: 0,
    refetchInterval: 10_000,
  }));

  const mailbox = () => {
    const mb = mailboxQuery.data?.mailbox;
    return mb?.sessionId === props.sessionId && Array.isArray(mb.messages) ? mb : null;
  };

  const visible = () => {
    const mb = mailbox();
    return managed() && !mailboxQuery.error && mb !== null && mb.pendingCount > 0 && mb.messages.length > 0;
  };

  return (
    <If when={visible()}>
      <View
        accessibilityLabel={t("mailboxTitle")}
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          paddingVertical: 8,
          gap: 8,
        }}
      >
        <Press
          onPress={() => collapsed.update(v => !v)}
          style={{ flexDirection: "row", alignItems: "center", gap: 10, width: "100%" }}
        >
          <Icon name="mail" size={16} tint={colors.faint} />
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, flexShrink: 0 }}>
            {t("mailboxTitle")}
          </Text>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 20, color: colors.faint, numberOfLines: 1 }}>
            {t("mailboxPending", { count: mailbox()!.pendingCount })}
          </Text>
          <Icon name={collapsed() ? "chevron-up" : "chevron-down"} size={16} tint={colors.faint} />
        </Press>

        <If when={!collapsed()}>
          <Scroll style={{ maxHeight: 180 }}>
            <View style={{ gap: 8, paddingRight: 4 }}>
              <Each of={[...mailbox()!.messages]} key={m => m.id}>
                {message => {
                  const failed = () => isDeliveryFailed(message());
                  const retrying = () => isDeliveryRetrying(message());
                  const state = () =>
                    failed()
                      ? (retrying() ? "retrying" : "failed")
                      : message().deliveryState === "sending"
                        ? "sending"
                        : message().readAt
                          ? "read"
                          : "pending";
                  const label = () =>
                    t(
                      state() === "retrying"
                        ? "mailboxDeliveryRetrying"
                        : state() === "failed"
                          ? "mailboxDeliveryFailed"
                          : state() === "sending"
                            ? "mailboxDeliverySending"
                            : state() === "read"
                              ? "mailboxReadPending"
                              : "mailboxPendingStatus",
                    );
                  const toneColor = () =>
                    state() === "failed"
                      ? smColor("red")
                      : state() === "retrying" || state() === "read"
                        ? smColor("amber")
                        : smColor("blue");
                  const showDeliveryState = () =>
                    !message().followup || state() === "failed" || state() === "retrying" || state() === "sending";
                  const ctxOpen = () => Boolean(openContexts()[message().id]);

                  return (
                    <View style={{ gap: 4, minWidth: 0 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: toneColor(), flexShrink: 0 }} />
                        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 20, color: colors.muted, numberOfLines: 1 }}>
                          {formatMailboxTitle(message())}
                        </Text>
                        <If when={!!message().followup}>
                          <FollowupStateText followup={message().followup!} />
                        </If>
                        <If when={showDeliveryState()}>
                          <Text style={{ fontSize: 11, color: toneColor(), flexShrink: 0 }}>{label()}</Text>
                        </If>
                      </View>

                      <If when={failed()}>
                        <View style={{ gap: 2, paddingLeft: 14 }}>
                          <Text style={{ fontSize: 11, lineHeight: 16, color: smColor("red") }}>
                            {formatDeliveryError(message().deliveryError) ?? t("overviewDeliveryFailed")}
                          </Text>
                          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                            {`${t("mailboxDeliveryAttempts", { count: message().deliveryAttempts })} · ${
                              retrying()
                                ? t("mailboxDeliveryRetryNext", { time: retryTime(message().nextRetryAt) })
                                : t("mailboxDeliveryAttention")
                            }`}
                          </Text>
                        </View>
                      </If>

                      <If when={!!message().contexts?.length}>
                        <View style={{ paddingLeft: 14, gap: 4 }}>
                          <Press
                            style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                            onPress={() => openContexts.update(prev => ({ ...prev, [message().id]: !prev[message().id] }))}
                          >
                            <Text style={{ fontSize: 11, color: colors.faint }}>
                              {t("mailboxContexts", { count: message().contexts!.length })}
                            </Text>
                            <Icon
                              name={ctxOpen() ? "chevron-up" : "chevron-down"}
                              size={12}
                              tint={colors.faint}
                            />
                          </Press>
                          <If when={ctxOpen()}>
                            <View style={{ gap: 4 }}>
                              <Each of={[...(message().contexts ?? [])]} key={c => c.thread.id}>
                                {context => {
                                  const lbl = () =>
                                    formatTriggerThreadLabel(
                                      {
                                        id: context().thread.id,
                                        kind: context().thread.kind,
                                        ref: context().thread.refId,
                                        url: context().thread.url ?? undefined,
                                      },
                                      context().thread.channelId,
                                      t,
                                    );
                                  const href = () => sourceHref(context().thread.channelId, context().thread.url ?? undefined);
                                  const title = () => sanitizeChatTitle(context().thread.title, lbl().text);
                                  return (
                                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                                      <Text style={{ fontSize: 11, color: colors.faint }}>{t(THREAD_KINDS[context().thread.kind])}</Text>
                                      <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1, flexShrink: 1 }}>{title()}</Text>
                                      <If when={!!href()}>
                                        <Press onPress={() => { void openUrl(href()!).catch(() => undefined); }}>
                                          <Text style={{ fontSize: 11, color: smColor("blue") }}>↗</Text>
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
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </If>
      </View>
    </If>
  );
}
