/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/ui/mailbox/notification.tsx */
import { signal, Text, View } from "nsh";
import { colors, Icon, Press } from "../../components/primitives";
import { useTranslation } from "../../hooks/use-translation";

export interface MailboxNoticeEvent {
  readonly time: string | number;
  readonly data: {
    readonly content: readonly { readonly type: string; readonly text?: string }[];
  };
}

export function Notification(props: { event: MailboxNoticeEvent }) {
  const { t } = useTranslation();
  const open = signal(false);
  const date = () => new Date(props.event.time);
  const timeText = () => {
    const d = date();
    return Number.isNaN(d.getTime())
      ? String(props.event.time)
      : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  const bodyText = () =>
    props.event.data.content
      .filter(block => block.type === "text" && typeof block.text === "string")
      .map(block => block.text!)
      .join("\n");

  return (
    <View style={{
      minWidth: 0,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.well,
      overflow: "hidden",
    }}>
      <Press
        onPress={() => open.update(v => !v)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          paddingVertical: 12,
          width: "100%",
        }}
      >
        <Icon name="chat" size={14} tint={colors.faint} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, color: colors.muted }}>{t("mailboxNotification")}</Text>
        <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"], flexShrink: 0 }}>{timeText()}</Text>
        <Icon name={open() ? "chevron-up" : "chevron-down"} size={12} tint={colors.faint} />
      </Press>
      <If when={open()}>
        <View style={{ paddingLeft: 40, paddingRight: 16, paddingBottom: 12, gap: 8 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{t("mailboxNotificationDescription")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted, userSelect: "text" }}>{bodyText()}</Text>
        </View>
      </If>
    </View>
  );
}
