// Adapted from DS Bot 22a99ffa0 cells.js, user-message.js, styles.js and mobile chat/items.tsx.
// Copyright 2026 Fei2411 and the DS Bot contributors. Apache-2.0. One native layout for all widths.
import { computed, linkedSignal, platform, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { markdownForDisplay, MarkdownView } from "../../../../../client/components/markdown-link";
import { copyText } from "../../../../../client/components/native/path-label";
import { column } from "../../../../../client/app/features/chat/message-list";
import { Tip, alpha, colors, isDark } from "../../../../../client/components/gallery-ui";
import { feedback, Tool } from "../../../../../client/app/features/sessions/controls";
import { INKS, inkName, isHex } from "../../notice/shared/inks.js";
import { colorOf } from "../../notice/shared/characters.js";
import type { Message, Target } from "../../shared/api";
import type { ChatProps } from "../contracts";
import { Avatar } from "../avatar/avatar";
import { MessageTools } from "./reply-actions";
import { BotImage } from "./bot-image";
import { detectSecrets } from "../settings/secret-mask";
import { cleanParts, messageClock, type chatRows, type Row } from "./conversation-rows";

type Projection = ReturnType<typeof chatRows>;
const desktop = platform.desktop;
const userInk = () => (isDark() ? "#141414" : "#fcfcfc");
const userFill = () => (isDark() ? "#f2f2f2" : "#070707");
const ink = () => (isDark() ? "#f2f2f2" : "#141414");
const caption = () => ({
  fontSize: desktop ? 11 : 12,
  lineHeight: desktop ? 14 : 16,
  color: alpha(ink(), 0.48),
});
function authorInk(author?: Target) {
  const color = colorOf(author);
  if (isHex(color)) return color;
  const key = color === "black" ? "gray" : inkName(color);
  return INKS[key as keyof typeof INKS]?.[isDark() ? 1 : 0] ?? colors.muted;
}

// DS Bot client/fold.js: stop at a line boundary if one fits, and never split a surrogate pair.
function foldPreview(source: string) {
  const body = source.replace(/^(\s*\n)+/, "");
  const head = body.split("\n", 10).join("\n");
  if (head.length <= 600) return head;
  const newline = head.lastIndexOf("\n", 600);
  const end = newline > 0 ? newline : 600;
  const last = head.charCodeAt(end - 1);
  return head.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
}

function Body(p: {
  chat: ChatProps;
  message?: Message;
  text: string;
  user: boolean;
  group: boolean;
  live: boolean;
  t: ChatProps["t"];
}) {
  const expanded = signal(false);
  const fold = computed(
    () =>
      desktop &&
      !p.live &&
      (p.user || p.group
        ? p.text.length > 1500 || p.text.split("\n").length > 25
        : p.text.length > 20000),
  );
  const preview = () => fold() && !expanded();
  const shown = computed(() => (preview() ? foldPreview(p.text) : p.text));
  const color = () => (p.user ? userInk() : ink());
  const fontSize = desktop ? 14 : 16;
  const markdown = computed(() =>
    markdownForDisplay(
      shown(),
      p.live,
      preview() ? p.t("展开查看链接", "Expand to see link") : p.t("链接不完整", "Incomplete link"),
    ),
  );
  return (
    <>
      <If
        when={p.user}
        else={
          <MarkdownView
            markdown={markdown()}
            selectable={desktop}
            codeBlockScrollbar={false}
            renderImage={(image) => <BotImage chat={p.chat} message={p.message} image={image} />}
            options={{ streaming: p.live, math: true }}
            codeBlockActions={[{ id: "copy", label: p.t("复制代码", "Copy code") }]}
            // A surrounding selectable list otherwise takes Android holds even
            // with TextView's own selection off. Links still receive normal taps.
            styles={{
              root: {
                gap: 10,
                fontSize,
                color: color(),
                lineHeight: 24,
                userSelect: desktop ? "text" : "none",
              },
              link: { color: p.user ? userInk() : colors.accent },
              codeBlockCode: { color: colors.code },
            }}
          />
        }
      >
        <Text
          style={{
            color: color(),
            fontSize,
            lineHeight: 24,
            userSelect: desktop ? "text" : "none",
          }}
        >
          {shown()}
        </Text>
      </If>
      <If when={fold()}>
        <Button
          onPress={() => expanded.set(!expanded())}
          expanded={expanded()}
          style={{ alignSelf: "flex-start", paddingTop: 6 }}
        >
          <Text style={{ color: color(), fontSize: 13, lineHeight: 20 }}>
            {expanded()
              ? p.t("收起", "Show less")
              : p.t(`显示全部 · ${p.text.length} 字`, `Show all · ${p.text.length} characters`)}
          </Text>
        </Button>
      </If>
    </>
  );
}

export function ReplyRow(p: {
  chat: ChatProps;
  row: () => Row;
  projection: () => Projection;
  quote: (text: string) => void;
}) {
  const { t } = p.chat;
  const user = p.row().kind === "user";
  const group = !user && p.chat.target.kind === "room";
  const item = () => p.row().item;
  const message = () => p.projection().messages.get(p.row().key);
  const imageOwner = () => {
    const item = message();
    if (item && !item.sessionId) return { ...item, sessionId: p.projection().sessionId };
    return item;
  };
  const prefs = () => p.chat.team.prefs;
  const flat = () => !user && prefs()?.layout === "flat";
  const span = signal(0);
  const inset = () => (p.chat.compact ? 12 : 16);
  const width = computed(() => {
    const available = Math.max(100, span() - inset() * 2);
    const narrow = !desktop && available < 520;
    const offset = group && !flat() ? 30 : 0;
    const fraction = Math.min(100, Math.max(50, prefs()?.width ?? 80)) / 100;
    if (user)
      return Math.round(
        Math.min(available * (narrow ? 0.86 : fraction), available - (desktop ? 52 : 0)),
      );
    if (flat())
      return Math.round(
        available * (desktop ? Math.min(100, Math.max(50, prefs()?.flatWidth ?? 100)) / 100 : 1),
      );
    const room = available - offset;
    return Math.round(
      Math.min(room * (narrow ? 0.93 : fraction), room - (desktop ? 82 : narrow ? 8 : 40)),
    );
  });
  const author = computed((): Target | undefined => {
    if (!group) return p.chat.target;
    const m = message();
    if (!m?.botId) return;
    const member = p.chat.team.bots.find((bot) => bot.id === m.botId);
    return {
      ...member,
      kind: "bot",
      id: m.botId,
      name: m.name || member?.name || "",
      color: member?.color ?? m.color,
    };
  });
  const name = () => author()?.name || message()?.name || "";
  const stamp = computed(() => messageClock(message()?.time, t, desktop));
  const timeTip = () => (desktop && stamp() ? <Tip label={stamp()} /> : undefined);
  const neighbors = () => p.projection().neighbors.get(p.row().key);
  function chain(other?: Message) {
    const m = message();
    if (!other || !m || other.sessionId !== m.sessionId) return false;
    if (group) return desktop && !!m.botId && other.botId === m.botId;
    if (!desktop) return other.name === m.name;
    if (flat()) return m.turn == null || other.turn == null || m.turn === other.turn;
    return m.seq != null && m.seq === other.seq && m.turn === other.turn;
  }
  const joined = () => chain(neighbors()?.prev);
  const continues = () => chain(neighbors()?.next);
  const header = () => (group || (desktop && flat())) && !joined();
  const showTime = () =>
    !desktop && !!stamp() && (user ? p.chat.target.kind !== "room" : !group && !continues());
  // DS Bot's .bt-astack ends with an empty, hoverable .bt-utime on direct replies.
  const reserveTime = () => desktop && !user && !group && !flat() && !continues() && !!stamp();
  const secrets = computed(() => (user ? detectSecrets(item().text) : []));
  const rawText = computed(() => item().text);
  const revealed = linkedSignal(() => {
    rawText();
    return new Set<string>();
  });
  function toggle(key: string) {
    const next = new Set(revealed());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    revealed.set(next);
  }
  // Mask the complete message before folding or copying, not just its preview.
  const copyText = computed(() => {
    const text = item().text;
    if (!secrets().length) return text;
    let cursor = 0,
      output = "";
    for (const span of secrets()) {
      output +=
        text.slice(cursor, span.start) + (revealed().has(span.key) ? span.raw : span.masked);
      cursor = span.end;
    }
    return output + text.slice(cursor);
  });
  const parts = computed(() => {
    const texts = cleanParts(message()?.texts ?? []);
    if (user || (!desktop && (!group || flat())) || texts.length < 2) return [copyText()];
    const suffix = item().text.slice(texts.join("\n\n").length);
    return [...texts.slice(0, -1), texts[texts.length - 1] + suffix];
  });
  const avatar = () => (
    <If when={!!author()}>
      <Button
        testID={`bot-speaker-${item().id}`}
        accessibilityLabel={t(`打开 ${name()} 的对话`, `Open ${name()}'s chat`)}
        disabled={!group || !p.chat.team.bots.some((bot) => bot.id === author()?.id)}
        style={{ width: 22, height: 22 }}
        onPress={() => {
          const id = author()?.id;
          if (id) p.chat.openCopy(id);
        }}
      >
        <Avatar target={author()!} team={p.chat.team} size={22} main={false} />
      </Button>
    </If>
  );
  // The native list reserves 13px below the final user row to keep its bottom anchor.
  const tail = () => p.projection().rows.at(-1)?.key === p.row().key;
  return (
    <View
      onLayout={(e) => span.set(e.bounds.size.width)}
      style={{
        ...column,
        paddingHorizontal: inset(),
        paddingTop: desktop ? (user ? 6 : joined() ? 4 : group ? 16 : 0) : group ? 6 : 2,
        paddingBottom: desktop ? (user ? (tail() ? 13 : 6) : 0) : 2,
      }}
    >
      <View
        testID={`app-msg-${item().id}`}
        style={{ flexDirection: "row", gap: 8, justifyContent: user ? "flex-end" : "flex-start" }}
      >
        <If when={group && !flat()}>
          <View
            style={{
              width: 22,
              justifyContent: desktop ? "flex-end" : "flex-start",
              paddingTop: desktop ? 0 : 22,
              paddingBottom: 1,
            }}
          >
            <If when={!continues()}>{avatar()}</If>
          </View>
        </If>
        <View
          style={{
            maxWidth: span() ? width() : "80%",
            alignItems: user ? "flex-end" : "flex-start",
            flexShrink: 1,
          }}
        >
          <If when={header()}>
            <View
              testID={`bot-speaker-head-${item().id}`}
              tooltip={timeTip()}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                maxWidth: "100%",
                marginLeft: flat() ? 0 : desktop ? 12 : 2,
                marginBottom: desktop ? 4 : 3,
              }}
            >
              <If when={flat() && desktop}>{avatar()}</If>
              <Text
                style={{
                  color: flat() ? ink() : authorInk(author()),
                  fontSize: flat() ? 13 : 12,
                  fontWeight: "500",
                  lineHeight: 16,
                  flexShrink: 1,
                  numberOfLines: 1,
                }}
              >
                {name()}
              </Text>
              <If when={group && !!message()?.botId && message()?.botId === p.chat.target.admin}>
                <Text
                  style={{
                    color: colors.muted,
                    fontSize: 11,
                    lineHeight: 14,
                    paddingVertical: 1,
                    paddingHorizontal: 5,
                    backgroundColor: alpha(ink(), 0.06),
                    borderRadius: 4,
                  }}
                >
                  {t("管理员", "Admin")}
                </Text>
              </If>
              <If when={!desktop && !!stamp()}>
                <Text style={caption()}>{stamp()}</Text>
              </If>
            </View>
          </If>
          <Each of={parts()} key={(_, index) => String(index)}>
            {(part, index) => (
              <View style={{ marginTop: index() ? 4 : 0, maxWidth: "100%" }}>
                <MessageTools
                  chat={p.chat}
                  flat={flat()}
                  id={`bot-bubble-${item().id}-${index()}`}
                  quote={p.quote}
                  quoteText={part()}
                  name={name()}
                  live={item().streaming && index() === parts().length - 1}
                  user={user}
                  text={desktop ? part() : copyText()}
                  steps={p.projection().steps.get(p.row().key)}
                  identity={JSON.stringify([
                    p.chat.scope,
                    p.chat.target.kind,
                    p.chat.target.id,
                    message()?.sessionId ?? p.chat.target.sessionId,
                    p.row().key,
                    index(),
                  ])}
                >
                  <View
                    tooltip={timeTip()}
                    style={{
                      flexShrink: 1,
                      maxWidth: "100%",
                      backgroundColor: flat()
                        ? "transparent"
                        : user
                          ? userFill()
                          : isDark()
                            ? "#262626"
                            : "#eeeeee",
                      borderRadius: flat() ? 0 : desktop ? 12 : 18,
                      borderTopLeftRadius:
                        !flat() && desktop && (joined() || index() > 0) ? 4 : undefined,
                      borderBottomLeftRadius:
                        !flat() && desktop && (continues() || index() < parts().length - 1)
                          ? 4
                          : undefined,
                      paddingHorizontal: flat() ? 0 : desktop ? 12 : 14,
                      paddingVertical: flat() ? 0 : desktop ? 8 : 9,
                    }}
                  >
                    <Body
                      chat={p.chat}
                      message={imageOwner()}
                      text={part()}
                      user={user}
                      group={group}
                      t={t}
                      live={item().streaming && index() === parts().length - 1}
                    />
                    <If when={index() === 0}>
                      <Each of={message()?.imageRefs ?? []} key={(file) => file.attachmentId}>
                        {(file) => (
                          <BotImage chat={p.chat} message={imageOwner()} attachment={file()} />
                        )}
                      </Each>
                    </If>
                    <If when={secrets().length > 0}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignSelf: "flex-end",
                          flexWrap: "wrap",
                          backgroundColor: colors.surface,
                          borderRadius: 8,
                        }}
                      >
                        <Each of={secrets()}>
                          {(span) => (
                            <Tool
                              compact
                              name={revealed().has(span().key) ? "eye-off" : "eye"}
                              label={
                                revealed().has(span().key)
                                  ? t("隐藏密钥", "Hide secret")
                                  : t("显示密钥", "Reveal secret")
                              }
                              onPress={() => toggle(span().key)}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </MessageTools>
              </View>
            )}
          </Each>
          <If when={reserveTime()}>
            <View tooltip={timeTip()} style={{ width: 32, height: 14 }} />
          </If>
          <If when={showTime() || (user && !!message()?.via)}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                marginTop: desktop ? (user ? 2 : 0) : 2,
                marginLeft: desktop ? 0 : 4,
              }}
            >
              <If when={user && !!message()?.via}>
                <Text style={caption()}>
                  {t(`来自 ${message()?.via}`, `via ${message()?.via}`)}
                </Text>
              </If>
              <If when={showTime()}>
                <Text testID={`bot-stamp-${item().id}`} style={caption()}>
                  {stamp()}
                </Text>
              </If>
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}

export function SideReply(p: {
  row: () => Row;
  chat: ChatProps;
  cancel: (id: string) => void;
  busy: boolean;
  quote: (text: string) => void;
}) {
  const user = p.row().kind === "user";
  const { t } = p.chat;
  const source = () => p.row().item.text;
  const markdown = computed(() =>
    markdownForDisplay(source(), false, t("链接不完整", "Incomplete link")),
  );
  return (
    <View
      style={{
        paddingRight: 12,
        paddingLeft: desktop && user ? 76 : 12,
        paddingTop: user ? 16 : 8,
        alignItems: user ? "flex-end" : "flex-start",
      }}
    >
      <If
        when={p.row().item.streaming}
        else={
          <MessageTools
            id={`bot-side-bubble-${p.row().kind}-${p.row().item.id}`}
            chat={p.chat}
            user={user}
            flat={!user}
            live={false}
            text={source()}
            quoteText={source()}
            quote={p.quote}
          >
            <If
              when={user}
              else={
                <>
                  <MarkdownView
                    markdown={markdown()}
                    selectable={desktop}
                    renderImage={(image) => <BotImage chat={p.chat} image={image} />}
                    styles={{
                      root: {
                        fontSize: 13,
                        lineHeight: 19,
                        color: ink(),
                        gap: 8,
                        userSelect: desktop ? "text" : "none",
                      },
                    }}
                  />
                  <If when={markdown() !== source()}>
                    <Tool
                      compact
                      name="copy"
                      label={t("复制原文", "Copy source")}
                      onPress={() =>
                        void copyText(
                          source(),
                          t("zh", "en") === "zh",
                          undefined,
                          t("已复制原文", "Source copied"),
                        )
                      }
                    />
                  </If>
                </>
              }
            >
              <Text
                style={{
                  maxWidth: desktop ? "100%" : "85%",
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 18,
                  backgroundColor: userFill(),
                  color: userInk(),
                  fontSize: 13,
                  lineHeight: 19,
                  userSelect: desktop ? "text" : "none",
                }}
              >
                {source()}
              </Text>
            </If>
          </MessageTools>
        }
      >
        <Text style={{ color: colors.muted, fontSize: 13 }}>{t("回答中…", "Answering…")}</Text>
        <Button
          {...feedback()}
          disabled={p.busy || p.chat.readOnly}
          onPress={() => p.cancel(p.row().item.id)}
          style={{ padding: 6 }}
        >
          <Text style={{ color: colors.text }}>{t("取消", "Cancel")}</Text>
        </Button>
      </If>
    </View>
  );
}
