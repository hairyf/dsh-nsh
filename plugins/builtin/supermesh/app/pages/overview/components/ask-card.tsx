/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/ask-card.tsx */
import { ChoiceRows } from "../../../../../../../client/components/native/interaction-cards";
import { PathLabel } from "../../../../../../../client/components/native/path-label";
import { signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { postApiSupermeshAskIdAnswer } from "../../../apis";
import type { GetApiSupermeshPendingResponse, PostApiSupermeshAskidAnswerBody } from "../../../apis/index.type";
import { Empty } from "../../../components/empty";
import {
  Button,
  colors,
  Input,
  inputLook,
  Press,
  smColor,
  Tag,
} from "../../../components/primitives";
import { channelMeta } from "../../../config/channels";
import { refreshAnswer } from "../../../config/refresh";
import { useActions } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";

type PendingAskItem = GetApiSupermeshPendingResponse["pendingAsks"][number];

const REPO_SOURCE_KEYS = {
  local: "repoAddSourceLocal",
  clone: "repoAddSourceClone",
  init: "repoAddSourceInit",
} as const;

function ApprovalChannelBadge(props: { channelId: string }) {
  const { t } = useTranslation();
  const IconComp = channelMeta(props.channelId).icon;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <IconComp width={14} height={14} />
      <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
        {t(channelMeta(props.channelId).label)}
      </Text>
    </View>
  );
}

function formatAskTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function AskCard(props: {
  asks: readonly PendingAskItem[];
  loading: boolean;
  error: Error | null;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { openThread, openTicket } = useActions();
  const drafts = signal<Record<string, string>>({});

  const answer = createMutation(() => ({
    mutationFn: async ({ id, body }: { id: string; body: PostApiSupermeshAskidAnswerBody }) => {
      const result = await postApiSupermeshAskIdAnswer({ id: encodeURIComponent(id) }, body);
      const settled = Boolean(result && (result.answeredBy || result.answeredAt || result.closedAt || result.status === "cancelled" || result.status === "done"));
      if (!result || result.id !== id || !settled)
        throw new Error(t("askSubmitFailed"));
      if (result.repoAction && !result.repoAction.ok)
        throw new Error(t("repoAddFailed", { error: result.repoAction.error ?? t("commonError") }));
    },
    onSettled: () => refreshAnswer(client),
  }));

  const submitBody = (id: string, body: PostApiSupermeshAskidAnswerBody) => answer.mutate({ id, body });
  const setDraft = (id: string, text: string) => drafts.update(prev => ({ ...prev, [id]: text }));
  const submitDraft = (id: string, isRepoAdd: boolean) => {
    if (isRepoAdd || answer.isPending) return;
    const text = (drafts()[id] ?? "").trim();
    if (!text) return;
    answer.mutate(
      { id, body: { answer: text } },
      {
        onSuccess: () => {
          drafts.update(prev => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        },
      },
    );
  };

  const orphanError = () => Boolean(answer.error && !props.asks.some(item => item.id === answer.variables?.id));

  return (
    <View
      accessibilityLabel={t("actionCenterPendingAsks")}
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
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingHorizontal: 20,
          paddingVertical: 10,
          gap: 4,
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
            {t("actionCenterPendingAsks")}
          </Text>
          <If when={props.asks.length > 0}>
            <Tag tone="warn">{String(props.asks.length)}</Tag>
          </If>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
          {t("actionCenterPendingAsksDesc")}
        </Text>
      </View>

      <View style={{ padding: 20, gap: 12 }}>
        <If when={orphanError()}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>
            {answer.error instanceof Error ? answer.error.message : String(answer.error)}
          </Text>
        </If>
        <If when={!!props.error}>
          <Text style={{ fontSize: 12, color: smColor("red") }}>
            {props.error?.message || t("askLoadFailed")}
          </Text>
        </If>

        <If
          when={!(props.loading && props.asks.length === 0)}
          else={
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          }
        >
          <If
            when={props.asks.length > 0}
            else={
              <View
                style={{
                  borderRadius: 12,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor: colors.border,
                  paddingHorizontal: 16,
                  paddingVertical: 20,
                }}
              >
                <Empty
                  compact
                  title={t("actionCenterPendingAsksEmpty")}
                  description={t("actionCenterPendingAsksEmptyDesc")}
                />
              </View>
            }
          >
            <View style={{ gap: 12 }}>
              <Each of={[...props.asks]} key={msg => msg.id}>
                {message => {
                  const expanded = signal(false);
                  const selected = signal<number[]>([]);
                  const prompt = () => message().prompt;
                  const options = () => prompt()?.options ?? [];
                  const summary = () => prompt()?.summary || prompt()?.detail?.split("\n")[0];
                  const allowCustom = () => !options().length || prompt()?.allowCustom !== false;
                  const custom = () => (allowCustom() ? drafts()[message().id]?.trim() : "");
                  const response = () =>
                    [...selected().map((i) => options()[i]?.label), custom()]
                      .filter(Boolean)
                      .join("\n");
                  const approval = () => message().approval;
                  const repoAction = () => message().repoAction;
                  const isRepoAdd = () =>
                    message().actionKind === "repo_add" || Boolean(repoAction());
                  const reason = () =>
                    repoAction()?.reason ||
                    message()
                      .message.split("\n")
                      .find((line) => line.startsWith("- 说明："))
                      ?.slice(5)
                      .trim();
                  const target = () => repoAction()?.directory || repoAction()?.url;
                  const busy = () => answer.isPending;
                  function submit() {
                    if (isRepoAdd() || busy() || !response()) return;
                    if (prompt()) submitBody(message().id, { answer: response() });
                    else submitDraft(message().id, false);
                  }
                  const failure = () => answer.variables?.id === message().id && answer.error
                    ? (answer.error instanceof Error ? answer.error.message : String(answer.error))
                    : null;

                  return (
                    <View
                      style={{
                        minWidth: 0,
                        gap: 12,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.well,
                        padding: 16,
                      }}
                    >
                      <View style={{ gap: 6, minWidth: 0 }}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <If when={!!message().ticketId}>
                            <If
                              when={!!message().ticketTitle}
                              else={
                                <Press group hoverStyle={{}} onPress={() => openTicket(message().ticketId!)}>
                                  <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor("blue") }}>
                                    {message().ticketId!}
                                  </Text>
                                </Press>
                              }
                            >
                              <Text style={{ fontSize: 12, color: colors.faint }}>
                                {message().ticketId!}
                              </Text>
                            </If>
                          </If>
                          <If when={!!prompt()}>
                            <Tag tone="info">{t("askQuestionBadge")}</Tag>
                          </If>
                          <If when={!!repoAction()}>
                            <Text class="text-sm font-medium text-foreground">
                              {repoAction()?.name || repoAction()?.projectName || t("askRepoBadge")}
                            </Text>
                          </If>
                          <If when={!!repoAction()}>
                            <Tag tone="neutral">{t(REPO_SOURCE_KEYS[repoAction()!.sourceKind])}</Tag>
                          </If>
                          <If when={!!approval()}>
                            <Tag tone="warn">{t("askApprovalBadge")}</Tag>
                          </If>
                          <If when={!!approval()}>
                            <ApprovalChannelBadge channelId={approval()!.channelId} />
                          </If>
                          <If when={!!message().projectName}>
                            <Text style={{ fontSize: 12, color: colors.faint, numberOfLines: 1, flexShrink: 1 }}>
                              {message().projectName!}
                            </Text>
                          </If>
                          <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                              {formatAskTime(message().createdAt)}
                            </Text>
                            <If when={!!prompt()?.detail || !!repoAction()}>
                              <Button
                                size="small"
                                variant="ghost"
                                disabled={busy()}
                                label={t(expanded() ? "commonCollapse" : "askDetailsButton")}
                                onPress={() => expanded.set(!expanded())}
                              />
                            </If>
                            <If when={!repoAction()}>
                              <Button
                                size="small"
                                variant="ghost"
                                disabled={busy()}
                                label={t(prompt() ? "askDismissCompact" : "askDismissButton")}
                                onPress={() => submitBody(message().id, { decision: "dismiss" })}
                              />
                            </If>
                          </View>
                        </View>
                        <If when={!!message().ticketId && !!message().ticketTitle}>
                          <Press group hoverStyle={{}} onPress={() => openTicket(message().ticketId!)}>
                            <Text class="group-hover:underline" style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                              {message().ticketTitle!}
                            </Text>
                          </Press>
                        </If>
                      </View>

                      <If when={!!repoAction()}>
                        <If when={!!target()}>
                          <PathLabel path={target()!} />
                        </If>
                        <If when={expanded()}>
                          <View class="gap-1 rounded-lg bg-muted p-3">
                            <Each
                              of={[
                                [
                                  t("repoAddProjectLabel"),
                                  repoAction()?.projectName || repoAction()?.projectId,
                                ],
                                [t("repoAddNameLabel"), repoAction()?.name],
                                [t("repoAddDirectoryLabel"), repoAction()?.directory],
                                [t("repoAddUrlLabel"), repoAction()?.url],
                                [t("repoAddBranchLabel"), repoAction()?.defaultBranch],
                              ].filter(([, value]) => !!value)}
                            >
                              {(row) => (
                                <Text
                                  class="text-xs text-foreground"
                                  style={{ userSelect: "text" }}
                                >
                                  {row().join(" · ")}
                                </Text>
                              )}
                            </Each>
                            <If when={!!reason()}>
                              <Text class="text-xs text-muted-foreground">{reason()}</Text>
                            </If>
                          </View>
                        </If>
                      </If>

                      <If when={!!approval() && !!(approval()!.title || approval()!.summary)}>
                        <View
                          style={{
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: colors.surface,
                            paddingHorizontal: 14,
                            paddingVertical: 10,
                            gap: 4,
                          }}
                        >
                          <If when={!!approval()!.title}>
                            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                              {approval()!.title!}
                            </Text>
                          </If>
                          <If when={!!approval()!.summary}>
                            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                              {approval()!.summary!}
                            </Text>
                          </If>
                        </View>
                      </If>

                      <If when={!repoAction()}>
                        <Text
                          class="text-sm font-medium text-foreground"
                          style={{ userSelect: "text" }}
                        >
                          {prompt()?.question || message().message}
                        </Text>
                        <If when={!!summary()}>
                          <Text class="text-xs text-muted-foreground">{summary()}</Text>
                        </If>
                        <If when={!!options().length}>
                          <ChoiceRows
                            label={t(prompt()?.multiSelect ? "askMultiSelect" : "askSingleSelect")}
                            options={options().map((option) => ({
                              label: option.label.replace(
                                /\s*\(Recommended\)$/i,
                                " · " + t("channelAuthorizeRecommended"),
                              ),
                              description: option.description ?? null,
                            }))}
                            multi={!!prompt()?.multiSelect}
                            selected={selected()}
                            change={selected.set}
                            disabled={busy()}
                          />
                        </If>
                      </If>
                      <View style={{ gap: 8, minWidth: 0 }}>
                        <If when={!isRepoAdd() && allowCustom()}>
                          <Input
                            {...inputLook()}
                            value={drafts()[message().id] ?? ""}
                            placeholder={t(
                              options().length ? "askCustomAnswerPlaceholder" : "askInputLabel",
                            )}
                            accessibilityLabel={t("askInputLabel")}
                            disabled={busy()}
                            onChange={({ value }) => setDraft(message().id, value)}
                            onSubmit={submit}
                          />
                        </If>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
                          <If when={!isRepoAdd() && !!message().threadId}>
                            <Button
                              size="small"
                              variant="ghost"
                              label={t("askOpenTopic")}
                              onPress={() => openThread(message().threadId!)}
                            />
                          </If>
                          <If when={!isRepoAdd()}>
                            <Button
                              size="small"
                              variant={approval() ? "secondary" : "primary"}
                              disabled={busy() || !response()}
                              label={t("askSubmit")}
                              onPress={submit}
                            />
                          </If>
                          <If when={isRepoAdd() || !!approval()}>
                            <Button
                              size="small"
                              variant="secondary"
                              disabled={busy()}
                              label={t(isRepoAdd() ? "repoAddRejectButton" : "askRejectButton")}
                              onPress={() => submitBody(message().id, { decision: "reject", answer: isRepoAdd() ? "拒绝" : "忽略" })}
                            />
                            <Button
                              size="small"
                              variant="primary"
                              disabled={busy()}
                              label={t(isRepoAdd() ? "repoAddApproveButton" : "askApproveButton")}
                              onPress={() => submitBody(message().id, { decision: "approve", answer: isRepoAdd() ? "批准" : "允许建单" })}
                            />
                          </If>
                        </View>
                      </View>

                      <If when={expanded() && !!prompt()?.detail}>
                        <Text class="text-xs rounded-lg p-3 bg-muted text-muted-foreground">
                          {prompt()?.detail}
                        </Text>
                      </If>
                      <If when={!!failure()}>
                        <Text style={{ fontSize: 12, color: smColor("red") }}>
                          {failure()!}
                        </Text>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </If>
      </View>
    </View>
  );
}
