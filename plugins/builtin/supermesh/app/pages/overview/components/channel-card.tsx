/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/channel-card.tsx */
import { Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshChannel } from "../../../apis";
import { Empty } from "../../../components/empty";
import { ChannelsIcon } from "../../../components/icons";
import { colors, keys, smColor } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import { ChannelTile } from "./channel-tile";
import { SummaryCard } from "./summary-card";

export function ChannelCard(props: { row: boolean; onMore: () => void }) {
  const { t } = useTranslation();
  const query = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
  }));
  const items = () => (query.data ?? [])
    .map(channel => ({ id: channel.id, kind: channel.kind, name: channel.name, connected: channel.status === "online" }))
    .sort((left, right) => Number(right.connected) - Number(left.connected));
  const displayed = () => items().slice(0, 3);
  const connectedCount = () => items().filter(channel => channel.connected).length;

  return (
    <SummaryCard
      row={props.row}
      title={t("overviewChannels")}
      meta={`${connectedCount()}/${items().length}`}
      icon={<ChannelsIcon width={18} height={18} color={colors.text} style={{ flexShrink: 0 }} />}
      actionLabel={t("overviewMoreChannels")}
      onMore={props.onMore}
    >
      <If
        when={!query.error}
        else={
          <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {query.error instanceof Error ? query.error.message : t("commonError")}
          </Text>
        }
      >
        <If
          when={!query.isLoading}
          else={
            <Text style={{ marginTop: "auto", fontSize: 12, lineHeight: 20, color: colors.faint }}>
              {t("commonLoading")}
            </Text>
          }
        >
          <If
            when={items().length > 0}
            else={
              <Empty
                title={t("overviewChannelsEmpty")}
                description={t("overviewChannelsEmptyDescription")}
                icon={<ChannelsIcon width={24} height={24} color={colors.muted} />}
              />
            }
          >
            <View style={{ marginTop: "auto", minHeight: 98, flexDirection: "row", gap: 8 }}>
              <Each of={displayed()} key={channel => channel.id}>
                {channel => <ChannelTile channel={channel()} />}
              </Each>
            </View>
          </If>
        </If>
      </If>
      <Text style={{ marginTop: "auto", paddingTop: 12, fontSize: 12, lineHeight: 20, color: colors.faint }}>
        {t("overviewOtherChannel")}
      </Text>
    </SummaryCard>
  );
}
