/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/header.tsx */
import { Text, View } from "nsh";
import type { GetApiSupermeshChannelResponse } from "../../../../apis/index.type";
import { alpha, Button, colors, smColor, smTint, SmSwitch, Spinner, Tag } from "../../../../components/primitives";
import { CHANNELS } from "../../../../config/channels";
import { useTranslation } from "../../../../hooks/use-translation";
import type { OverviewChannelKind } from "../../../../types";

type Channel = GetApiSupermeshChannelResponse[number];

const statuses = {
  connected: { dot: "done", tone: "success", label: "channelChatStatusConnected" },
  connecting: { dot: "ongoing", tone: "info", label: "channelChatStatusConnecting" },
  error: { dot: "error", tone: "danger", label: "channelChatStatusError" },
  disconnected: { dot: "idle", tone: "quiet", label: "channelChatStatusDisconnected" },
  configured: { dot: "done", tone: "success", label: "channelConfigured" },
  unconfigured: { dot: "idle", tone: "quiet", label: "channelNotConfigured" },
  disabled: { dot: "idle", tone: "quiet", label: "channelDisabled" },
  unsupported: { dot: "idle", tone: "quiet", label: "channelUnsupported" },
} as const;

export type ChannelStatusDot = "done" | "ongoing" | "error" | "idle";

export function StatusDot(props: { state: ChannelStatusDot; size?: number }) {
  const size = () => props.size ?? (props.state === "ongoing" ? 12 : 7);
  const dotColor = () => {
    switch (props.state) {
      case "done": return smColor("green");
      case "ongoing": return smColor("blue");
      case "error": return smColor("red");
      default: return colors.faint;
    }
  };
  return (
    <If when={props.state === "ongoing"} else={
      <View style={{
        width: size(),
        height: size(),
        borderRadius: size() / 2,
        backgroundColor: dotColor(),
        flexShrink: 0,
      }} />
    }>
      <Spinner size={size()} tint={smColor("blue")} />
    </If>
  );
}

export function channelStatus(channel?: Channel) {
  if (!channel?.supported) return statuses.unsupported;
  if (channel.hasCredential && !channel.enabled) return statuses.disabled;
  if (channel.category === "git") return channel.hasCredential ? statuses.configured : statuses.unconfigured;
  return statuses[channel.connectionStatus ?? "disconnected"];
}

export function DetailHeader(props: {
  kind: OverviewChannelKind;
  channel?: Channel;
  busy: boolean;
  onDelete?: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const meta = () => CHANNELS[props.kind];
  const status = () => channelStatus(props.channel);
  const isBot = () => props.channel?.category === "bot" || meta().category === "bot";
  const isPrivateOnly = () => Boolean(props.channel?.capabilities?.includes("private_only"));
  const canDelete = () => !isBot() || Boolean(props.channel?.dsBotAvailable && props.channel?.providerId);

  const renderIcon = () => {
    const IconComp = meta().icon;
    return <IconComp width={27} height={27} />;
  };

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          backgroundColor: colors.raised,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {renderIcon()}
      </View>
      <View style={{ gap: 2, minWidth: 0 }}>
        <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text }}>
          {props.channel?.name ?? t(meta().label)}
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelSettings")}</Text>
      </View>
      <If when={!!props.channel}>
        <View style={{ marginLeft: "auto", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <If when={isPrivateOnly()}>
            <Tag tone="quiet">{t("channelWechatPrivateBadge")}</Tag>
          </If>
          <View style={{
            height: 20,
            paddingHorizontal: status().tone === "quiet" ? 2 : 7,
            borderRadius: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: status().tone === "success"
              ? smTint("green", 0.13)
              : status().tone === "info"
                ? smTint("blue", 0.13)
                : status().tone === "danger"
                  ? smTint("red", 0.13)
                  : status().tone === "quiet"
                    ? "transparent"
                    : alpha(colors.text, 0.06),
          }}>
            <StatusDot state={status().dot} size={status().dot === "ongoing" ? 12 : 7} />
            <Text style={{
              fontSize: 11,
              fontWeight: "500",
              numberOfLines: 1,
              color: status().tone === "success"
                ? smColor("green")
                : status().tone === "info"
                  ? smColor("blue")
                  : status().tone === "danger"
                    ? smColor("red")
                    : colors.faint,
            }}>
              {t(status().label)}
            </Text>
          </View>
          <If when={Boolean(props.channel?.hasCredential)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <If when={!!props.onDelete}>
                <Button
                  size="small"
                  variant="danger"
                  disabled={props.busy || !canDelete()}
                  label={t(isBot() ? "channelDsBotDelete" : "channelChatClearCredentials")}
                  onPress={() => props.onDelete?.()}
                />
              </If>
              <SmSwitch
                checked={Boolean(props.channel?.enabled)}
                disabled={props.busy}
                label={t("channelChatEnableSwitch")}
                onChange={props.onToggle}
              />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
