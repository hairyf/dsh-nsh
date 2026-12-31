/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-qr-bind.tsx */
import { Image, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshChannelIdAuthenticationAuthenticationId,
  postApiSupermeshChannelIdAuthentication,
} from "../../../../apis";
import type { PostApiSupermeshChannelidAuthenticationResponse } from "../../../../apis/index.type";
import { Button, colors, smColor } from "../../../../components/primitives";
import { keys } from "../../../../config/query-keys";
import { refreshChatChannels } from "../../../../config/refresh";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatChannelId } from "../../../../types/chat";
import { StatusDot } from "./header";

export function ChatQrBind(props: {
  kind: ChatChannelId;
  disabled: boolean;
  primary?: boolean;
  relogin?: boolean;
  onBound?: (botName?: string) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const session = signal<PostApiSupermeshChannelidAuthenticationResponse | null>(null);
  const startError = signal<string | null>(null);
  const encodedId = () => encodeURIComponent(props.kind);

  const startAuth = createMutation(() => ({
    mutationFn: () => postApiSupermeshChannelIdAuthentication({ id: encodedId() }, {}),
    onSuccess: (data) => {
      startError.set(null);
      if (data.status === "succeeded") {
        session.set(null);
        props.onBound?.(data.account?.login);
        return;
      }
      session.set(data);
    },
    onError: (error: unknown) => {
      startError.set(error instanceof Error ? error.message : "qr_start_failed");
    },
    onSettled: (data) => (data?.status === "pending" ? undefined : refreshChatChannels(client)),
  }));

  const authId = () => session()?.id ?? "";
  const poll = createQuery(() => ({
    queryKey: keys.channelAuthentication(props.kind, authId()),
    queryFn: async () => {
      const next = await getApiSupermeshChannelIdAuthenticationAuthenticationId({
        id: encodedId(),
        authenticationId: authId(),
      });
      if (next.status === "succeeded") {
        session.set(null);
        props.onBound?.(next.account?.login);
        await refreshChatChannels(client);
      }
      return next;
    },
    enabled: Boolean(authId()),
    staleTime: 0,
    refetchInterval: (query: any) => ((query.state?.data?.status ?? session()?.status) === "pending" ? 1_500 : false),
  }));

  const current = () => (session() ? (poll.data ?? session()) : null);
  const safeQrDataUrl = () => {
    const url = current()?.qrCodeDataUrl;
    return url && url.startsWith("data:image/") ? url : null;
  };
  const isPending = () => startAuth.isPending || current()?.status === "pending";
  const isScanned = () => current()?.status === "pending" && current()?.qrStatus === "scanned";

  const handleRefresh = () => {
    startError.set(null);
    startAuth.mutate(undefined, {
      onSuccess: (next) => {
        if (next.status !== "succeeded" && next.id === authId()) {
          void poll.refetch();
        }
      },
    });
  };

  const handleCancel = () => {
    session.set(null);
    startError.set(null);
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 208, gap: 2 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatQrTitle")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatQrHelp")}</Text>
        </View>
        <If when={!current()}>
          <Button
            size="small"
            variant={props.primary ? "primary" : "secondary"}
            busy={startAuth.isPending}
            disabled={props.disabled || startAuth.isPending}
            label={t(startAuth.isPending ? "channelChatQrGenerating" : props.relogin ? "channelChatQrRelogin" : "channelChatQrBind")}
            onPress={() => startAuth.mutate()}
          />
        </If>
      </View>

      <If when={!!startError()}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
          {t("channelChatQrFailed", { error: startError()! })}
        </Text>
      </If>

      <If when={Boolean(current() && current()!.status !== "succeeded")}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 16,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.well,
          padding: 16,
        }}>
          <If when={Boolean(safeQrDataUrl() && current()?.status === "pending")}>
            <View style={{
              width: 160,
              height: 160,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: "#ffffff",
              padding: 8,
              flexShrink: 0,
            }}>
              <Image src={safeQrDataUrl()!} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
            </View>
          </If>
          <View style={{ flex: 1, minWidth: 192, gap: 10 }}>
            <If when={current()?.status === "pending"}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <StatusDot state="ongoing" size={12} />
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.text, flexShrink: 1 }}>
                  {t(
                    isScanned()
                      ? "channelChatQrScannedHint"
                      : safeQrDataUrl()
                        ? "channelChatQrScanHint"
                        : "channelChatQrGenerating",
                  )}
                </Text>
              </View>
            </If>
            <If when={current()?.status === "failed"}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
                {current()?.error === "qr_expired"
                  ? t("channelQqQrExpired")
                  : t("channelChatQrFailed", { error: current()?.error || current()?.output || "" })}
              </Text>
            </If>
            <If when={!!poll.error}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
                {t("channelChatQrFailed", { error: poll.error instanceof Error ? poll.error.message : "poll_failed" })}
              </Text>
            </If>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Button
                size="small"
                variant="secondary"
                disabled={props.disabled || startAuth.isPending}
                label={t("channelQqQrRefresh")}
                onPress={handleRefresh}
              />
              <Button
                size="small"
                variant="ghost"
                disabled={startAuth.isPending}
                label={t(isPending() ? "channelQqQrCancel" : "channelCancel")}
                onPress={handleCancel}
              />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
