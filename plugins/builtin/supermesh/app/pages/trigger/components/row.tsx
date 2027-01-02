/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/components/row.tsx */
import { Text, View } from "nsh";
import { ActivityIcon } from "../../../components/icons";
import { colors, Press, Tag } from "../../../components/primitives";
import { CHANNELS, isChannelKind } from "../../../config/channels";
import { useActions } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { formatActorDisplay, sanitizeChatText, sanitizeChatTitle } from "../../../utils/display";
import { deliveryStatus, formatTriggerThreadLabel, KINDS, STATUSES, type Topic } from "../model";

export function Row(props: { topic: Topic; first?: boolean }) {
  const { t } = useTranslation();
  const { openThread } = useActions();
  const record = () => props.topic.latest;
  const source = () => {
    const ch = record().channel;
    return isChannelKind(ch) ? CHANNELS[ch] : undefined;
  };
  const status = () => STATUSES[deliveryStatus({
    ...record(),
    deliveries: props.topic.events.flatMap(event => [...event.deliveries]),
  })];
  const channel = () => {
    const s = source();
    return s ? t(s.label) : record().channel;
  };
  const threadLabel = () => formatTriggerThreadLabel(record().thread, record().channel, t);
  const title = () => sanitizeChatTitle(record().thread.title, threadLabel().text);
  const preview = () => sanitizeChatText(record().text);
  const actor = () => formatActorDisplay(record().actor);

  const renderChannelIcon = () => {
    const IconComp = source()?.icon ?? ActivityIcon;
    return <IconComp width={18} height={18} />;
  };

  return (
    <View style={{ borderTopWidth: props.first ? 0 : 1, borderTopColor: colors.line }}>
      <Press
        group
        hoverStyle={{ backgroundColor: colors.raised }}
        onPress={() => openThread(record().thread.id)}
        accessibilityLabel={`${t("triggerOpenTopic")} ${title()}`}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
          padding: 16,
          width: "100%",
        }}
      >
        <View
          style={{
            marginTop: 2,
            width: 32,
            height: 32,
            borderRadius: 8,
            backgroundColor: colors.raised,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {renderChannelIcon()}
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text class="group-hover:underline" style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, flexShrink: 1 }}>
              {title()}
            </Text>
            <Text style={{ fontSize: 12, color: colors.faint, numberOfLines: 1 }}>{threadLabel().text}</Text>
            <Tag tone="neutral">{t(KINDS[record().kind])}</Tag>
            <If when={record().mentioned}>
              <Tag tone="info">{t("triggerMentioned")}</Tag>
            </If>
          </View>

          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted, numberOfLines: 1 }}>
            {preview()}
          </Text>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 2 }}>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{channel()}</Text>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>·</Text>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{actor()}</Text>
            <If when={!record().human}>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("triggerAutomated")}</Text>
            </If>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>·</Text>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("triggerEventCount", { count: props.topic.events.length })}</Text>
            <If when={!!record().thread.project}>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>·</Text>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{record().thread.project!}</Text>
            </If>
          </View>
        </View>

        <View style={{ alignItems: "flex-end", gap: 8, flexShrink: 0 }}>
          <Tag tone={status().tone}>{t(status().label)}</Tag>
          <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
            {record().at.slice(11, 16)}
          </Text>
          <Text style={{ fontSize: 11, color: colors.faint }}>{t("triggerOpenTopic")}</Text>
        </View>
      </Press>
    </View>
  );
}
