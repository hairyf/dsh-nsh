import { openUrl, signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { postApiSupermeshTicketIdUnsubscribe } from "../../../../apis";
import type { GetApiSupermeshTicketidResponse as Detail } from "../../../../apis/index.type";
import { ConfirmAction } from "../../../../components/confirm-action";
import { Empty } from "../../../../components/empty";
import { Button, Press, smColor, Tag } from "../../../../components/primitives";
import { keys } from "../../../../config/query-keys";
import { useActions } from "../../../../hooks/use-store";
import { useTranslation } from "../../../../hooks/use-translation";
import { isOpaqueIdentifier } from "../../../../utils/display";
import { sourceHref, THREAD_KINDS } from "../../../trigger/model";
import { Section } from "./section";

const relations = {
  source: "mailboxFollowupRelationSource",
  followed: "mailboxFollowupRelationFollowed",
  context: "mailboxFollowupRelationContext",
} as const;

export function Subscriptions(p: { detail: Detail }) {
  const { t } = useTranslation();
  const { openThread } = useActions();
  const client = useQueryClient();
  const items = () => [
    ...p.detail.subscriptions.flatMap((link) => {
      const thread = p.detail.topics.find((topic) => topic.id === link.threadId);
      return thread ? [{ thread, threadId: link.threadId, relation: link.relation }] : [];
    }),
    ...p.detail.contexts.map(({ thread, threadId }) => ({
      thread,
      threadId,
      relation: "context" as const,
    })),
  ];
  type Item = ReturnType<typeof items>[number];
  const title = ({ thread }: Item) => {
    const text = thread.title.trim();
    return text && !isOpaqueIdentifier(text) ? text : t(THREAD_KINDS[thread.kind]);
  };
  const target = signal<Item | null>(null);
  const unsubscribe = createMutation(() => ({
    mutationFn: (threadId: string) =>
      postApiSupermeshTicketIdUnsubscribe(
        { id: encodeURIComponent(p.detail.ticket.id) },
        { threadId },
      ),
    onSuccess: () => target.set(null),
    onSettled: async () => {
      await Promise.all(
        [keys.ticket, keys.topic, keys.thread, keys.trigger].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
    },
  }));
  return (
    <Section
      title={t("ticketSubscriptions")}
      meta={<Text class="text-xs text-muted-foreground">{String(items().length)}</Text>}
    >
      <If when={!items().length}>
        <Empty inline title={t("ticketSubscriptionsEmpty")} />
      </If>
      <Each of={items()} key={(item) => item.relation + ":" + item.threadId}>
        {(item) => {
          const href = () => sourceHref(item().thread.channelId, item().thread.url ?? undefined);
          return (
            <View class="flex-row flex-wrap items-center gap-2">
              <Tag
                tone={
                  item().relation === "context"
                    ? "outline"
                    : item().relation === "source"
                      ? "info"
                      : "neutral"
                }
              >
                {t(relations[item().relation])}
              </Tag>
              <Press style={{ flex: 1, minWidth: 100 }} onPress={() => openThread(item().threadId)}>
                <Text class="text-sm font-medium text-foreground">{title(item())}</Text>
              </Press>
              <If when={!!href()}>
                <Button
                  variant="ghost"
                  size="small"
                  label={t("triggerOpenEvent")}
                  onPress={() => {
                    void openUrl(href()!).catch(() => undefined);
                  }}
                />
              </If>
              <Button
                variant="ghost"
                size="small"
                disabled={unsubscribe.isPending}
                label={t("unsubscribe")}
                onPress={() => {
                  unsubscribe.reset();
                  target.set(item());
                }}
              />
            </View>
          );
        }}
      </Each>
      <If when={!!unsubscribe.data}>
        <Text class="text-xs" style={{ color: smColor("green") }}>
          {t(unsubscribe.data?.removed ? "ticketUnsubscribeSuccess" : "ticketUnsubscribeAlready")}
        </Text>
      </If>
      <ConfirmAction
        open={!!target()}
        danger
        title={t("ticketUnsubscribeTitle")}
        target={target() ? title(target()!) : undefined}
        description={t(
          target()?.relation === "source"
            ? "ticketUnsubscribeSourceDescription"
            : "ticketUnsubscribeDescription",
        )}
        dismiss={t("unsubscribeDismiss")}
        confirm={t(unsubscribe.isPending ? "unsubscribing" : "unsubscribeConfirm")}
        pending={unsubscribe.isPending}
        error={unsubscribe.error}
        onClose={() => target.set(null)}
        onConfirm={() => unsubscribe.mutate(target()!.threadId)}
      />
    </Section>
  );
}
