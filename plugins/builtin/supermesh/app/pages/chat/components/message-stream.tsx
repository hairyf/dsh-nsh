import { useDshContext } from "../../../hooks/use-dsh-context";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/components/message-stream.tsx */
import { Scroll, Text, View } from "nsh";
import { Empty } from "../../../components/empty";
import { ActivityIcon } from "../../../components/icons";
import { Button, colors, Input, inputLook, Press, smColor, SmSwitch, SupermeshImage, Tag } from "../../../components/primitives";
import { channelKindOf, CHANNELS } from "../../../config/channels";
import { useTranslation } from "../../../hooks/use-translation";
import { sanitizeChatText, sanitizeChatTitle } from "../../../utils/display";
import {
  type ChatMessageFilterStatus,
  type ChatRoomDetailData,
  compactChat,
  formatChatMessageSender,
  formatShortTime,
  messageStatusMeta,
} from "../model";

const STATUS_FILTERS: readonly {
  id: ChatMessageFilterStatus;
  label: "chatStatusAll" | "chatStatusBuffered" | "chatStatusNotified" | "chatStatusDismissed" | "chatStatusDirect" | "chatStatusFollowed" | "chatStatusBot";
}[] = [
  { id: "all", label: "chatStatusAll" },
  { id: "buffered", label: "chatStatusBuffered" },
  { id: "notified", label: "chatStatusNotified" },
  { id: "dismissed", label: "chatStatusDismissed" },
  { id: "direct", label: "chatStatusDirect" },
  { id: "followed", label: "chatStatusFollowed" },
  { id: "bot", label: "chatStatusBot" },
];

const DIRECT_FILTERS = STATUS_FILTERS.filter(item => item.id === "all" || item.id === "direct" || item.id === "bot");

export function MessageStream(props: {
  detail: ChatRoomDetailData;
  query: string;
  statusFilter: ChatMessageFilterStatus;
  includeDismissed: boolean;
  onQueryChange: (next: string) => void;
  onStatusFilterChange: (next: ChatMessageFilterStatus) => void;
  onIncludeDismissedChange: (next: boolean) => void;
  onOpenThread: (threadId: string) => void;
}) {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const filters = () =>
    CHANNELS[channelKindOf(props.detail.room.channelId)].category === "bot" ? DIRECT_FILTERS : STATUS_FILTERS;

  return (
    <View style={{ minWidth: 0 }}>
      <View style={{ gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line, paddingHorizontal: 16, paddingVertical: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <Input
            {...inputLook({ style: { flex: 1, minWidth: 176, flexShrink: 1, fontSize: 12 } })}
            value={props.query}
            placeholder={t("chatSearchMessagesPlaceholder")}
            accessibilityLabel={t("chatSearchMessagesPlaceholder")}
            onChange={({ value }) => props.onQueryChange(value)}
          />
          <If when={props.detail.dismissedCount > 0}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <SmSwitch
                checked={props.includeDismissed}
                label={t("chatShowDismissed", { count: props.detail.dismissedCount })}
                onChange={props.onIncludeDismissedChange}
              />
              <Text style={{ fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                {t("chatShowDismissed", { count: props.detail.dismissedCount })}
              </Text>
            </View>
          </If>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Each of={[...filters()]} key={f => f.id}>
              {item => {
                const active = () => props.statusFilter === item().id;
                return (
                  <Press
                    onPress={() => props.onStatusFilterChange(item().id)}
                    style={{
                      height: 24,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: active() ? smColor("blue") : colors.border,
                      backgroundColor: active() ? colors.well : "transparent",
                      paddingHorizontal: 8,
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "500", color: active() ? colors.text : colors.muted }}>
                      {t(item().label)}
                    </Text>
                  </Press>
                );
              }}
            </Each>
          </View>
          <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
            {t("chatMessagesSummary", { visible: props.detail.messages.length, total: props.detail.totalMessages })}
          </Text>
        </View>
      </View>

      <Scroll style={{ maxHeight: compactChat(ctx) ? undefined : 560 }}>
        <If when={props.detail.messages.length > 0} else={
          <Empty
            style={{ minHeight: 0, gap: 10, paddingVertical: 40 }}
            title={t("chatMessagesEmpty")}
            description={t("chatMessagesEmptyDescription")}
            icon={<ActivityIcon width={22} height={22} />}
          />
        }>
          <View>
            <Each of={[...props.detail.messages]} key={m => m.messageId}>
              {(msg, idx) => {
                const meta = () => messageStatusMeta(msg().status);
                const muted = () => msg().status === "dismissed";
                const sender = () => formatChatMessageSender(msg());
                const bodyText = () => (msg().text ? sanitizeChatText(msg().text) : "");
                const runTitle = () => (msg().runTitle ? sanitizeChatTitle(msg().runTitle!, "") : "");
                const imageUrls = () => (msg().imageUrls ?? []).filter(url => url.startsWith("/api/supermesh/"));

                return (
                  <View style={{
                    gap: 6,
                    borderTopWidth: idx() === 0 ? 0 : 1,
                    borderTopColor: colors.line,
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                    opacity: muted() ? 0.7 : 1,
                  }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                          {sender().text}
                        </Text>
                        <Tag tone={meta().tone}>{t(meta().label)}</Tag>
                        <If when={!!msg().imagePaths && msg().imagePaths!.length > 0}>
                          <Tag tone="outline">{t("chatMessageImageCount", { count: msg().imagePaths!.length })}</Tag>
                        </If>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
                        <If when={!!msg().threadId}>
                          <Button
                            size="small"
                            variant="ghost"
                            label={t("chatOpenTriggerThread")}
                            onPress={() => props.onOpenThread(msg().threadId!)}
                          />
                        </If>
                        <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                          {formatShortTime(msg().createdAt)}
                        </Text>
                      </View>
                    </View>

                    <If when={!!bodyText()}>
                      <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text, userSelect: "text" }}>
                        {bodyText()}
                      </Text>
                    </If>

                    <If when={imageUrls().length > 0}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
                        <Each of={imageUrls()} key={(_, i) => `${msg().messageId}:img:${i}`}>
                          {(url, i) => (
                            <SupermeshImage
                              url={url()}
                              caption={t("chatMessageImageCount", { count: i() + 1 })}
                              height={80}
                              style={{ width: 112 }}
                            />
                          )}
                        </Each>
                      </View>
                    </If>

                    <If when={!!runTitle()}>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: colors.muted }}>
                        {t("chatMessageProposalTitle", { title: runTitle() })}
                      </Text>
                    </If>

                    <If when={!!msg().dismissedReason && msg().status === "dismissed"}>
                      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
                        {t("chatMessageDismissedReason", { reason: msg().dismissedReason! })}
                      </Text>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
