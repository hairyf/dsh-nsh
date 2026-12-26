/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/detail/components/answer-box.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import { getApiSupermeshPending, postApiSupermeshAskIdAnswer } from "../../../../apis";
import type { PostApiSupermeshAskidAnswerBody } from "../../../../apis/index.type";
import { Button, colors, Input, inputLook, smColor, Tag } from "../../../../components/primitives";
import { keys } from "../../../../config/query-keys";
import { refreshAnswer } from "../../../../config/refresh";
import { useTranslation } from "../../../../hooks/use-translation";

export function AnswerBox(props: { threadId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const failure = signal<string | null>(null);
  const draft = signal("");

  const pendingQuery = createQuery(() => ({
    queryKey: keys.pending,
    queryFn: () => getApiSupermeshPending(),
    refetchInterval: 15_000,
  }));

  const answer = createMutation(() => ({
    mutationFn: (input: { id: string; body: PostApiSupermeshAskidAnswerBody }) =>
      postApiSupermeshAskIdAnswer({ id: encodeURIComponent(input.id) }, input.body),
    onSettled: () => refreshAnswer(client),
  }));

  const ask = () =>
    pendingQuery.data?.pendingAsks.find(message => message.kind === "ask" && message.threadId === props.threadId);

  const submitBody = (body: PostApiSupermeshAskidAnswerBody, clearDraft = false): void => {
    const currentAsk = ask();
    if (!currentAsk) return;
    failure.set(null);
    void answer.mutateAsync({ id: currentAsk.id, body }).then((result) => {
      if (!result || result.id !== currentAsk.id || (!result.answeredBy && !result.answeredAt))
        throw new Error(t("askSubmitFailed"));
      if (clearDraft) draft.set("");
    }).catch((error: unknown) => {
      failure.set(error instanceof Error ? error.message : t("askSubmitFailed"));
    });
  };

  const submitDraft = () => {
    const text = draft().trim();
    if (!text || answer.isPending) return;
    submitBody({ answer: text }, true);
  };

  return (
    <If when={!!ask()}>
      <View style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        padding: 16,
        gap: 10,
      }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("askAnswerTopicTitle")}</Text>
          <If when={!!ask()?.approval}>
            <Tag tone="warn">{t("askApprovalBadge")}</Tag>
          </If>
        </View>

        <If when={!!ask()?.approval && (!!ask()?.approval?.title || !!ask()?.approval?.summary)}>
          <View style={{
            gap: 4,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.well,
            paddingHorizontal: 12,
            paddingVertical: 8,
          }}>
            <If when={!!ask()?.approval?.title}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{ask()!.approval!.title!}</Text>
            </If>
            <If when={!!ask()?.approval?.summary}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{ask()!.approval!.summary!}</Text>
            </If>
          </View>
        </If>

        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{ask()!.message}</Text>

        <If when={!!ask()?.approval}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Button
              size="small"
              variant="primary"
              label={t("askApproveButton")}
              disabled={answer.isPending}
              onPress={() => submitBody({ decision: "approve", answer: "允许建单" })}
            />
            <Button
              size="small"
              variant="secondary"
              label={t("askRejectButton")}
              disabled={answer.isPending}
              onPress={() => submitBody({ decision: "reject", answer: "忽略" })}
            />
          </View>
        </If>

        <View style={{ gap: 8 }}>
          <Input
            {...inputLook({ style: { fontSize: 12 } })}
            value={draft()}
            accessibilityLabel={t("askInputLabel")}
            disabled={answer.isPending}
            onChange={({ value }) => draft.set(value)}
            onSubmit={submitDraft}
          />
          <Button
            size="small"
            variant={ask()?.approval ? "secondary" : "primary"}
            label={t("askSubmit")}
            disabled={answer.isPending || !draft().trim()}
            onPress={submitDraft}
          />
        </View>

        <If when={!!failure()}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>{failure()!}</Text>
        </If>
      </View>
    </If>
  );
}
