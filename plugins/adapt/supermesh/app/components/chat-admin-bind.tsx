/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/chat-admin-bind.tsx */
import { Clipboard, effect, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshChatAdminBindId,
  getApiSupermeshChatAdminBind,
  getApiSupermeshSetting,
  postApiSupermeshChatAdminBind,
} from "../apis";
import { keys } from "../config/query-keys";
import { useTranslation } from "../hooks/use-translation";
import type { ChatChannelId } from "../types/chat";
import { formatChannelName, middleEllipsis } from "../utils/display";
import { Button, colors, Press, smColor, smTint, Tag } from "./primitives";

interface CreatedSecretState {
  id: string;
  code: string;
  expiresAt: string;
  account?: string;
}

function formatClockTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function ChatAdminBind(props: {
  channelId: ChatChannelId;
  disabled?: boolean;
  onBound?: (bound: { boundSenderId?: string; account?: string }) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const account = signal("");
  const created = signal<CreatedSecretState | null>(null);
  const copied = signal(false);
  const errorMessage = signal<string | null>(null);
  const syncedUsedIds = new Set<string>();

  const settingQuery = createQuery(() => ({
    queryKey: keys.setting,
    queryFn: () => getApiSupermeshSetting(),
  }));
  const adminAccounts = () => (settingQuery.data?.administrators ?? []).map(n => n.trim()).filter(Boolean);

  const listQuery = createQuery(() => ({
    queryKey: keys.chatAdminBind(props.channelId),
    queryFn: () => getApiSupermeshChatAdminBind({ channel: props.channelId }),
    refetchInterval: (query: any) => {
      const items: any[] = query.state?.data?.tokens ?? [];
      const cur = created();
      const hasPending = items.some(item => item.status === "pending") || (cur && !items.some(item => item.id === cur.id));
      return hasPending ? 2_500 : false;
    },
  }));

  const tokens = () => listQuery.data?.tokens ?? [];
  const createdToken = () => {
    const cur = created();
    return cur ? tokens().find(item => item.id === cur.id) : undefined;
  };
  const createdUsed = () => createdToken()?.status === "used";
  const createdInactive = () => {
    const tok = createdToken();
    return Boolean(tok && tok.status !== "pending" && tok.status !== "used");
  };

  effect(() => {
    const newlyUsed = tokens().filter(item => item.status === "used" && !syncedUsedIds.has(item.id));
    if (newlyUsed.length === 0) return;
    for (const item of newlyUsed) {
      syncedUsedIds.add(item.id);
      props.onBound?.({ boundSenderId: item.boundSenderId, account: item.account });
    }
    void client.invalidateQueries({ queryKey: keys.channel, exact: true });
    void client.invalidateQueries({ queryKey: keys.administrator });
    void client.invalidateQueries({ queryKey: keys.chat });
    void client.invalidateQueries({ queryKey: keys.setting });
  });

  const createMut = createMutation(() => ({
    mutationFn: () => postApiSupermeshChatAdminBind({
      channelId: props.channelId,
      ...(adminAccounts().includes(account()) ? { account: account() } : {}),
    }),
    onSuccess: (res) => {
      errorMessage.set(null);
      copied.set(false);
      created.set({
        id: res.token.id,
        code: res.code,
        expiresAt: res.token.expiresAt,
        account: res.token.account,
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.chatAdminBind(props.channelId) }),
    onError: (err: unknown) => errorMessage.set(err instanceof Error ? err.message : String(err)),
  }));

  const revokeMutation = createMutation(() => ({
    mutationFn: (tokenId: string) => deleteApiSupermeshChatAdminBindId({ id: tokenId }),
    onSuccess: (_res, tokenId) => {
      errorMessage.set(null);
      if (created()?.id === tokenId) created.set(null);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.chatAdminBind(props.channelId) }),
    onError: (err: unknown) => errorMessage.set(err instanceof Error ? err.message : String(err)),
  }));

  const copyCode = async () => {
    const code = created()?.code;
    if (!code) return;
    try {
      await Clipboard.writeText(code);
      copied.set(true);
      setTimeout(() => copied.set(false), 2_000);
    } catch {}
  };

  const busy = () => Boolean(props.disabled || createMut.isPending || revokeMutation.isPending);
  const pendingTokens = () => tokens().filter(item => item.status === "pending" && item.id !== created()?.id);
  const recentUsedTokens = () => tokens().filter(item => item.status === "used" && item.id !== created()?.id).slice(0, 3);

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatAdminBindTitle")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatAdminBindHelp")}</Text>
        </View>
        <Button
          size="small"
          variant="secondary"
          disabled={busy()}
          busy={createMut.isPending}
          label={createMut.isPending ? t("channelChatAdminBindGenerating") : t("channelChatAdminBindGenerate")}
          onPress={() => createMut.mutate()}
        />
      </View>

      <If when={adminAccounts().length > 0}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelChatAdminBindAccount")}</Text>
          <Each of={adminAccounts()} key={n => n}>
            {name => {
              const active = () => account().trim().toLowerCase() === name().toLowerCase();
              return (
                <Press
                  disabled={busy()}
                  onPress={() => account.set(active() ? "" : name())}
                  style={{
                    height: 24,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: active() ? smColor("blue") : colors.border,
                    backgroundColor: active() ? smTint("blue", 0.08) : colors.surface,
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 11, color: active() ? colors.text : colors.muted }}>{name()}</Text>
                </Press>
              );
            }}
          </Each>
        </View>
      </If>

      <If when={!!created() && !createdInactive()}>
        <View style={{
          borderRadius: 10, borderWidth: 1, borderColor: colors.border,
          backgroundColor: colors.surface, padding: 12, gap: 8,
        }}>
          <If when={createdUsed() && !!createdToken()} else={
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <View style={{
                  borderRadius: 6, borderWidth: 1, borderColor: colors.border,
                  backgroundColor: colors.well, paddingHorizontal: 10, paddingVertical: 4,
                }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text, letterSpacing: 1.5, userSelect: "text" }}>
                    {created()!.code}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Button size="small" variant="secondary" label={copied() ? t("channelChatAdminBindCopied") : t("channelChatAdminBindCopy")} onPress={() => void copyCode()} />
                  <Button size="small" variant="danger" label={t("channelChatAdminBindRevoke")} disabled={revokeMutation.isPending}
                    onPress={() => revokeMutation.mutate(created()!.id)} />
                </View>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: smColor("blue") }} />
                  <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatAdminBindWaiting")}</Text>
                </View>
                <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                  {t("channelChatAdminBindExpiresAt", { time: formatClockTime(created()!.expiresAt) })}
                </Text>
              </View>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                {`${created()!.account ? t("channelChatAdminBindLinked", { account: created()!.account! }) : t("channelChatAdminBindChannelOnly")} ${t("channelChatAdminBindSendHint")}`}
              </Text>
            </View>
          }>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: smColor("green") }} />
                <Text style={{ fontSize: 12, fontWeight: "500", color: smColor("green") }}>
                  {t("channelChatAdminBindSuccess", {
                    member: createdToken()?.boundSenderName || createdToken()?.boundSenderId || "",
                    id: middleEllipsis(createdToken()?.boundSenderId || "", { head: 8, tail: 6 }),
                  })}
                </Text>
              </View>
              <If when={!!createdToken()?.boundChannelId}>
                <Tag tone="success">{formatChannelName(createdToken()!.boundChannelId!)}</Tag>
              </If>
            </View>
          </If>
        </View>
      </If>

      <If when={!!errorMessage()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{t("channelChatAdminBindError", { error: errorMessage()! })}</Text>
      </If>

      <If when={pendingTokens().length > 0 || recentUsedTokens().length > 0}>
        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
          <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>{t("channelChatAdminBindRecentTitle")}</Text>
          <Each of={pendingTokens()} key={item => item.id}>
            {item => (
              <View style={{
                flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between",
                gap: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
                paddingHorizontal: 10, paddingVertical: 6,
              }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 12, color: colors.text }}>{item().codeHint}</Text>
                  <Tag tone="warn">{t("channelChatAdminBindStatusPending")}</Tag>
                  <If when={!!item().account}><Text style={{ fontSize: 11, color: colors.muted }}>{item().account!}</Text></If>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                    {t("channelChatAdminBindExpiresAt", { time: formatClockTime(item().expiresAt) })}
                  </Text>
                  <Button size="small" variant="danger" label={t("channelChatAdminBindRevoke")} disabled={revokeMutation.isPending}
                    onPress={() => revokeMutation.mutate(item().id)} />
                </View>
              </View>
            )}
          </Each>
          <Each of={recentUsedTokens()} key={item => item.id}>
            {item => (
              <View style={{
                flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between",
                gap: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
                paddingHorizontal: 10, paddingVertical: 6,
              }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Tag tone="success">{t("channelChatAdminBindStatusUsed")}</Tag>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
                    {item().boundSenderName || middleEllipsis(item().boundSenderId || "", { head: 8, tail: 6 })}
                  </Text>
                  <If when={!!item().account}><Text style={{ fontSize: 11, color: colors.muted }}>{`→ ${item().account}`}</Text></If>
                  <If when={!!item().boundChannelId}><Tag tone="quiet">{formatChannelName(item().boundChannelId!)}</Tag></If>
                </View>
                <If when={!!item().usedAt}>
                  <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                    {formatClockTime(item().usedAt!)}
                  </Text>
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
