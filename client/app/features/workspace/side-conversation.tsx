import { Text, View, type JSX } from "nsh";
import { Button, colors, Icon } from "../../../components/gallery-ui";
import { Composer, type ComposerProps } from "../chat/composer";
import { MessageList, type MessageSource } from "../chat/message-list";
import { Palette } from "../../ui/palette";
import { note } from "./parts";

export function SideConversation(p: {
  store: ComposerProps["store"];
  t: (zh: string, en: string) => string;
  source?: MessageSource;
  embedded: NonNullable<ComposerProps["embedded"]>;
  empty: string | undefined;
  setup?: () => JSX.Element;
  beforeComposer?: () => JSX.Element;
  caption?: string;
  waiting?: () => string;
  error: () => string;
  refresh?: () => void;
  quoteToMain?: (text: string) => void;
  pickModel?: (id: string) => void;
}) {
  const { store, t, quoteToMain, error } = p;
  const sending = p.embedded.textOnly?.sending ?? store.sending;
  const waiting = p.waiting ?? (() => "");
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={!!p.caption}>
        <Text style={{ ...note(), textAlign: "center", padding: 12 }}>{p.caption}</Text>
      </If>
      <MessageList
        source={p.source}
        store={store}
        compact
        empty={
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 12, padding: 22 }}>
            <Icon name="chat" size={24} tint={colors.muted} />
            <If when={!!p.setup} else={
              <Text style={{ ...note(), textAlign: "center", fontSize: 14 }}>{p.empty}</Text>
            }>
              {p.setup?.()}
            </If>
          </View>
        }
        extraSelectionActions={quoteToMain ? getText => [
          { label: t("引用到主对话", "Quote in main chat"), onSelect: () => quoteToMain(getText()) },
        ] : undefined}
        renderRowExtra={quoteToMain ? item => (
          <If when={item().kind === "assistant" && !store.transcript().running}>
            <View style={{ alignSelf: "flex-start" }}>
              <Button
                variant="ghost"
                size="small"
                label={t("引用到主对话", "Quote in main chat")}
                onPress={() => {
                  const msg = item();
                  if (msg.kind !== "assistant" || !msg.item.text) return;
                  quoteToMain(msg.item.text);
                }}
              />
            </View>
          </If>
        ) : undefined}
      />
      <If when={sending() || waiting() || error()}>
        <View style={{ paddingHorizontal: 12, paddingTop: 4, gap: 6 }}>
          <If when={sending() || waiting()}>
            <Text style={{ ...note(), numberOfLines: 2 }}>
              {sending() ? t("正在发送…", "Sending…") : t("等待确认：", "Awaiting confirmation: ") + waiting()}
            </Text>
          </If>
          <If when={error()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ ...note(), color: colors.danger, userSelect: "text", flex: 1 }}>{error()}</Text>
              <If when={!!p.refresh}>
                <Button variant="ghost" size="small" label={t("刷新", "Refresh")} onPress={() => p.refresh?.()} />
              </If>
            </View>
          </If>
        </View>
      </If>
      {p.beforeComposer?.()}
      <Composer store={store} compact onOpenPage={() => {}} embedded={p.embedded} sessionId={p.source?.sessionId} />
      <If when={!!p.pickModel && !!store.overlay()}>
        <Palette store={store} close={() => store.overlay.set(null)} pickModel={p.pickModel} />
      </If>
    </View>
  );
}
