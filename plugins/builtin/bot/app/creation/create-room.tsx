import {
  cleanup,
  computed,
  Image,
  platform,
  signal,
  Text,
  View,
  windowSize,
  type InputRef,
} from "nsh";
import { Button as BaseButton, Command, Input, type CommandItem, type CommandRef } from "nsh/base";
import { alpha, Button, colors } from "../../../../../client/components/gallery-ui";
import { groupSender, foldPastedText } from "./create-send";
import { groupDraft } from "../../shared/creation";
import { Avatar } from "../avatar/avatar";
import type { CreationProps } from "./create-ui";
import { CreateBot } from "./create-bot";
import { CreateIcon, errorStyle, IconButton, reason, row } from "./create-ui";

// mark.js AdminStar (the smaller star, not the Main Bot badge).
const star =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M5 .6l1.3 2.8 3 .3-2.3 2 .7 3L5 7.2 2.3 8.7l.7-3L.7 3.7l3-.3z" fill="#fff"/></svg>',
  );
function AdminStar() {
  return (
    <View
      style={{
        width: 12,
        height: 12,
        borderRadius: 6,
        backgroundColor: "#ff9800",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Image src={star} style={{ width: 7, height: 7 }} />
    </View>
  );
}

// new-chat.js: the admin is a separate slot, not the first selected member.
export function GroupChat(p: CreationProps) {
  const { t } = p;
  const admin = signal(""),
    picked = signal<string[]>([]),
    query = signal(p.initialName ?? ""),
    highlighted = signal<string | null>(null);
  const message = signal(p.brief ?? ""),
    pasted = signal(""),
    draft = signal<string | null>(null);
  const busy = signal(false),
    error = signal("");
  let closed = false,
    composingMessage = false,
    input: CommandRef | undefined,
    composer: InputRef | undefined;
  const { roomFor, send, clear } = groupSender(p.api);
  cleanup(() => {
    closed = true;
  });
  const bot = (id: string) => p.team.bots.find((b) => b.id === id);
  const owner = () => bot(admin());
  const recipients = computed(() =>
    [admin(), ...picked()].flatMap((id) => {
      const b = bot(id);
      return b ? [b] : [];
    }),
  );
  const placeholder = () => {
    const names = recipients()
      .map((b) => b.name)
      .join(t("、", " and "));
    return names ? t(`给 ${names} 发消息`, `Message ${names}`) : t("给 Bot 发消息", "Message Bot");
  };
  const text = () => (message() + pasted()).trim();
  const disabled = () => busy() || !!p.team.readOnly;
  const group = () => (owner() ? groupDraft(p.team, [admin(), ...picked()], admin(), "") : null);
  const items = computed(() => {
    const roster = p.team;
    const wanted = query().trim().toLowerCase();
    const matches = roster.bots.filter(
      (bot) =>
        !picked().includes(bot.id) &&
        bot.id !== admin() &&
        (wanted === "" ||
          bot.name.toLowerCase().includes(wanted) ||
          (bot.role ?? "").toLowerCase().includes(wanted)),
    );
    const exact = roster.bots.some((bot) => bot.name.toLowerCase() === wanted);
    const options: CommandItem[] = matches.map((b) => ({ id: "bot:" + b.id, label: b.name }));
    if (wanted && !exact)
      options.push({
        id: "new",
        label: t(`新建 Bot「${query().trim()}」`, `Create new Bot “${query().trim()}”`),
      });
    return options;
  });
  function choose(id: string) {
    if (disabled() || closed) return;
    if (id === "new") {
      error.set("");
      draft.set(query().trim());
      return;
    }
    const value = id.slice(4);
    if (!bot(value) || picked().includes(value) || admin() === value) return;
    if (!owner()) admin.set(value);
    else picked.set([...picked(), value]);
    query.set("");
    if (platform.desktop) input?.focus();
  }
  function remove(id: string) {
    if (disabled()) return;
    if (id === admin()) admin.set("");
    else picked.set(picked().filter((x) => x !== id));
    if (platform.desktop) input?.focus();
  }
  async function create() {
    const selection = group();
    if (closed || disabled() || !selection) return;
    const { members, admin } = selection;
    const { sectionId } = p;
    const body = text();
    busy.set(true);
    error.set("");
    try {
      const room = await roomFor(members, {
        admin,
        ...(sectionId ? { sectionId } : {}),
        ...(body ? {} : { greet: true }),
      });
      if (!room?.id) throw Error(t("未返回会话 ID", "Missing chat ID"));
      if (closed) return;
      if (body) await send(room.id, body);
      if (!closed) p.created("room:" + room.id);
    } catch (e) {
      if (!closed) {
        error.set(reason(e));
        busy.set(false);
      }
    }
  }
  return (
    <View
      style={{ flex: 1, minWidth: 0 }}
      onKeyDown={(e) => {
        if (draft() !== null || e.isComposing || e.defaultPrevented) return;
        if (e.key === "Backspace" && !query() && !composingMessage)
          remove(picked().at(-1) ?? admin());
      }}
    >
      <If when={draft() === null}>
        <Command
          ref={(v) => {
            input = v;
          }}
          testID="bot-recipient"
          autoFocus={platform.desktop}
          searchable
          filterable={false}
          style={{ flexShrink: 1 }}
          query={query()}
          items={items()}
          onQueryChange={(e) => query.set(e.query)}
          onHighlightChange={(e) => highlighted.set(e.highlighted)}
          onSelect={(e) => choose(e.id)}
          onCancel={p.cancel}
          placeholder={
            owner()
              ? t("想和谁聊…", "Who to chat with…")
              : t("选择群管理员", "Choose the group admin")
          }
          searchAccessibilityLabel={t("收件人", "Recipient")}
          searchPrefix={
            <View style={{ ...row, gap: 6, flexWrap: "wrap", maxWidth: "100%" }}>
              <Text style={{ color: colors.muted, fontSize: 14 }}>{t("发给：", "To:")}</Text>
              <If when={!owner()}>
                <AdminStar />
              </If>
              <Each of={recipients()} key={(b) => b.id}>
                {(b) => (
                  <View
                    style={{
                      ...row,
                      gap: 5,
                      height: 24,
                      paddingLeft: 4,
                      paddingRight: 6,
                      borderRadius: 12,
                      backgroundColor: alpha(colors.text, 0.06),
                      maxWidth: "100%",
                    }}
                  >
                    <Avatar target={{ ...b(), kind: "bot" }} team={p.team} size={16} />
                    <Text
                      style={{ color: colors.text, fontSize: 13, numberOfLines: 1, flexShrink: 1 }}
                    >
                      {b().name}
                    </Text>
                    <If when={admin() === b().id}>
                      <AdminStar />
                    </If>
                    <IconButton
                      id={"bot-remove-" + b().id}
                      icon="Close"
                      size={12}
                      side={16}
                      label={t(`移除 ${b().name}`, `Remove ${b().name}`)}
                      onPress={() => remove(b().id)}
                      disabled={disabled()}
                    />
                  </View>
                )}
              </Each>
            </View>
          }
          searchSuffix={
            <View style={{ ...row, gap: 6 }}>
              <If when={!!owner()}>
                <Button
                  testID="bot-create"
                  size="small"
                  label={t("新建群聊", "Create group chat")}
                  disabled={disabled() || !group()}
                  onPress={create}
                />
              </If>
              <IconButton
                id="bot-create-close"
                icon="Close"
                side={24}
                label={t("关闭新对话", "Close new chat")}
                onPress={p.cancel}
              />
            </View>
          }
          searchBarStyle={{
            ...row,
            flexWrap: "wrap",
            gap: 6,
            minHeight: 48,
            paddingVertical: 6,
            paddingLeft: 12,
            paddingRight: 32,
            borderBottomWidth: 1,
            borderColor: colors.border,
            maxWidth: 614,
          }}
          searchStyle={{ flex: 1, minWidth: 120, height: 26, fontSize: 14, color: colors.text }}
          listStyle={{
            marginHorizontal: 32,
            marginTop: 4,
            maxWidth: 550,
            maxHeight: Math.min(420, windowSize().height * 0.6),
            backgroundColor: colors.surface,
            padding: 6,
            borderWidth: 0.5,
            borderColor: colors.border,
            borderRadius: 12,
            gap: 2,
          }}
          itemClass="rounded-lg focus:bg-black/5 dark:focus:bg-white/10"
          itemStyle={{ paddingHorizontal: 8, paddingVertical: 7, minHeight: 36 }}
          empty={
            <Text style={{ padding: 14, fontSize: 13, textAlign: "center", color: colors.muted }}>
              {t("输入名字来新建 Bot", "Type a name to create a Bot")}
            </Text>
          }
          renderItem={(entry) => (
            <View
              testID={entry.id === "new" ? "bot-recipient-create" : "bot-pick-" + entry.id.slice(4)}
              style={{ ...row, gap: 10 }}
            >
              <If
                when={entry.id === "new"}
                else={
                  <If when={!!bot(entry.id.slice(4))}>
                    <Avatar
                      target={{ ...bot(entry.id.slice(4))!, kind: "bot" }}
                      team={p.team}
                      size={22}
                    />
                  </If>
                }
              >
                <CreateIcon icon="Plus" size={18} />
              </If>
              <Text
                style={{
                  flex: 1,
                  fontSize: 13,
                  lineHeight: 18,
                  color: colors.text,
                  numberOfLines: 1,
                }}
              >
                {entry.label}
              </Text>
              <If when={entry.id !== "new" && (highlighted() ?? items()[0]?.id) === entry.id}>
                <Text style={{ color: colors.muted, fontSize: 11 }}>
                  {owner() ? t("加入群聊", "Add to group chat") : t("设为管理员", "Make admin")}
                </Text>
              </If>
            </View>
          )}
        />
        <View style={{ flexGrow: 1 }} />
        <If when={!!error()}>
          <Text style={{ ...errorStyle(), padding: 12 }} role="alert">
            {error()}
          </Text>
        </If>
        <View style={{ alignItems: "center", paddingHorizontal: 16, paddingBottom: 14 }}>
          <View
            style={{
              width: "100%",
              maxWidth: 748,
              minHeight: 44,
              gap: 6,
              paddingVertical: 4,
              paddingHorizontal: 6,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.fieldBorder,
              backgroundColor: colors.background,
            }}
          >
            <If when={!!pasted()}>
              <View style={{ ...row, gap: 6, paddingHorizontal: 8 }}>
                <CreateIcon icon="Text" />
                <Text style={{ flex: 1, color: colors.text, fontSize: 12 }}>
                  {t(
                    `粘贴的文本 · ${Array.from(pasted()).length} 字符`,
                    `Pasted text · ${Array.from(pasted()).length} characters`,
                  )}
                </Text>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={disabled()}
                  label={t("放回", "Put back")}
                  onPress={() => {
                    message.set(message() + pasted());
                    pasted.set("");
                    composer?.focus();
                  }}
                />
                <IconButton
                  icon="Close"
                  disabled={disabled()}
                  label={t("移除粘贴的文本", "Remove pasted text")}
                  onPress={() => {
                    pasted.set("");
                    if (!text()) clear();
                  }}
                />
              </View>
            </If>
            <View style={{ ...row, gap: 6, alignItems: "flex-end" }}>
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  backgroundColor: alpha(colors.text, 0.06),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <CreateIcon icon="Plus" size={18} />
              </View>
              <Input
                testID="bot-room-message"
                ref={(v) => {
                  composer = v;
                }}
                multiline
                onFocus={() => {
                  composingMessage = true;
                }}
                onBlur={() => {
                  composingMessage = false;
                }}
                value={message()}
                disabled={disabled()}
                placeholder={placeholder()}
                accessibilityLabel={placeholder()}
                style={{
                  flex: 1,
                  minHeight: 34,
                  maxHeight: 140,
                  paddingVertical: 7,
                  paddingHorizontal: 4,
                  fontSize: 14,
                  lineHeight: 20,
                  color: colors.text,
                }}
                onChange={(e) => {
                  message.set(e.value);
                  if (!text()) clear();
                }}
                pasteBehavior="report"
                onPaste={(e) => {
                  if (!e.text) return;
                  if (foldPastedText(e.text) !== null && !e.files.length) pasted.set(e.text);
                  else composer?.insertText(e.text);
                }}
                submitBehavior={p.team.prefs?.enterToSend === false ? "newline" : "submit"}
                onSubmit={() => {
                  if (text()) void create();
                }}
                onKeyDown={(e) => {
                  if (!e.isComposing && e.key === "Escape") p.cancel();
                }}
              />
              <BaseButton
                testID="bot-room-send"
                accessibilityLabel={t("发送", "Send message")}
                disabled={disabled() || !group() || !text()}
                onPress={create}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  backgroundColor: colors.accent,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                disabledStyle={{ opacity: 0.3 }}
              >
                <CreateIcon icon="ArrowUp" color={colors.onAccent} />
              </BaseButton>
            </View>
          </View>
        </View>
      </If>
      <If when={draft() !== null}>
        <CreateBot
          {...p}
          kind="bot"
          initialName={draft() ?? ""}
          brief={text()}
          back={() => draft.set(null)}
        />
      </If>
    </View>
  );
}
