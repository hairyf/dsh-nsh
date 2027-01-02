/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/components/card.tsx */
import { Text, View } from "nsh";
import type { GetApiSupermeshChannelResponse } from "../../../apis/index.type";
import { colors, Press, smColor, Tag } from "../../../components/primitives";
import { CHANNELS } from "../../../config/channels";
import { useActions } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import type { OverviewChannelKind } from "../../../types";

export function Card(props: {
  kind: OverviewChannelKind;
  channelId?: string;
  mainAgentName?: string | null;
  channel?: GetApiSupermeshChannelResponse[number];
  isLoading: boolean;
  error: Error | null;
}) {
  const { t } = useTranslation();
  const { openChannel } = useActions();
  const connected = () => props.channel?.status === "online";
  const configured = () => props.channel?.configured ?? Boolean(props.channel?.accounts.length);
  const unsupported = () => props.channel?.supported === false || props.channel?.status === "unsupported";
  const status = () =>
    t(
      !configured()
        ? "channelNotConfigured"
        : unsupported()
          ? "channelUnsupported"
          : connected()
            ? "channelConnected"
            : props.channel?.status === "disabled"
              ? "channelDisabled"
              : "overviewDisconnected",
    );
  const meta = () => CHANNELS[props.kind];
  const name = () => props.channel?.name ?? t(meta().label);
  const targetId = () => props.channelId ?? props.channel?.id ?? props.kind;

  const renderIcon = () => {
    const IconComp = meta().icon;
    return <IconComp width={27} height={27} />;
  };

  return (
    <Press group
      onPress={() => openChannel(targetId())}
      accessibilityLabel={`${name()} · ${t("channelSettings")}`}
      hoverStyle={{ borderColor: colors.border, backgroundColor: colors.raised }}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 192,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        padding: 20,
        gap: 16,
      }}
    >
      <View
        style={{
          width: "100%",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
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
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 6,
          }}
        >
          <If when={!!props.mainAgentName}>
            <Tag tone="info">{props.mainAgentName!}</Tag>
          </If>
          <Tag tone="quiet">{props.isLoading ? t("channelLoading") : status()}</Tag>
        </View>
      </View>

      <View style={{ minWidth: 0, gap: 6 }}>
        <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{name()}</Text>
        <Text style={{ fontSize: 12, lineHeight: 19, color: colors.muted }}>{t(meta().description)}</Text>
      </View>

      <View style={{ marginTop: "auto" }}>
        <If when={!!props.error} else={
          <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor("blue") }}>
            {t(unsupported() ? "channelUnsupported" : "channelConfigure")}
          </Text>
        }>
          <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
            {t("channelLoadFailed", { error: props.error!.message })}
          </Text>
        </If>
      </View>
    </Press>
  );
}
