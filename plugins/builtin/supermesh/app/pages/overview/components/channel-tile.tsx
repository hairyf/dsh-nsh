/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/channel-tile.tsx */
import { Text, View } from "nsh";
import { CheckIcon } from "../../../components/icons";
import { colors } from "../../../components/primitives";
import { CHANNELS } from "../../../config/channels";
import { useTranslation } from "../../../hooks/use-translation";
import type { OverviewChannel } from "../../../types";

export function ChannelTile(props: { channel: OverviewChannel }) {
  const { t } = useTranslation();
  const Icon = () => CHANNELS[props.channel.kind].icon;
  return (
    <View
      accessibilityLabel={`${props.channel.name} ${t(props.channel.connected ? "overviewConnected" : "overviewDisconnected")}`}
      style={{
        position: "relative",
        flex: 1,
        minWidth: 0,
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        borderRadius: 12,
        paddingVertical: 14,
        paddingHorizontal: 6,
        backgroundColor: props.channel.connected ? colors.raised : "transparent",
        opacity: props.channel.connected ? 1 : 0.45,
      }}
    >
      {Icon()({ width: 28, height: 28 })}
      <Text testID={`sm-channel-${props.channel.kind}`}
        style={{
          maxWidth: "100%",
          fontSize: 12,
          lineHeight: 16,
          color: props.channel.connected ? colors.text : colors.faint,
          numberOfLines: 1,
        }}
      >
        {props.channel.name}
      </Text>
      <If when={props.channel.connected}>
        <View
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            width: 14,
            height: 14,
            borderRadius: 7,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CheckIcon width={10} height={10} color={colors.text} />
        </View>
      </If>
    </View>
  );
}
