/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-user-list.tsx */
import { signal, Text, View } from "nsh";
import type { GetApiSupermeshChatMemberResponse } from "../../../../apis/index.type";
import {
  colors,
  DropdownButton,
  Icon,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Press,
  smColor,
} from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatUserBinding } from "../../../../types/chat";
import { middleEllipsis, sanitizeChatTitle } from "../../../../utils/display";

const MAX_USER_ITEMS = 200;

export type ChatMemberOption = GetApiSupermeshChatMemberResponse["members"][number];

export function isValidChatUserId(value: string): boolean {
  return value.length > 0 && value.length <= 256 && !/[\s,]/.test(value);
}

export function formatShortMemberId(value: string): string {
  return middleEllipsis(value, { maxLength: 18, head: 8, tail: 6 });
}

interface PickerEntry {
  id: string;
  label: string;
  disabled?: boolean;
  onSelect?: () => void;
}

export function ChatUserList(props: {
  id: string;
  value: string[];
  disabled: boolean;
  describedBy: string;
  members?: readonly ChatMemberOption[];
  bindings?: readonly ChatUserBinding[];
  placeholder?: string;
  pickMode?: "access" | "member_id";
  administratorMode?: "picker" | "remove";
  excludedMemberIds?: ReadonlySet<string>;
  onSelectMember?: (member: ChatMemberOption, next: string[]) => void;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const adding = signal(false);
  const draft = signal("");
  const draftError = signal(false);
  const composing = signal(false);

  const items = () => props.value.map(entry => entry.trim()).filter(Boolean);
  const selectedKeys = () => new Set(items().map(entry => entry.toLowerCase()));
  const members = () => props.members ?? [];
  const bindings = () => props.bindings ?? [];
  const pickMode = () => props.pickMode ?? "access";

  const memberById = () => {
    const map = new Map<string, ChatMemberOption>();
    for (const member of members()) map.set(member.senderId.toLowerCase(), member);
    return map;
  };

  const bindingByAccount = () => {
    const map = new Map<string, ChatUserBinding>();
    for (const binding of bindings()) {
      const account = binding.account.trim();
      if (account) map.set(account.toLowerCase(), binding);
    }
    return map;
  };

  const accountByUserId = () => {
    const map = new Map<string, string>();
    for (const binding of bindings()) {
      const account = binding.account.trim();
      if (!account) continue;
      for (const userId of binding.userIds) {
        const key = userId.trim().toLowerCase();
        if (key && !map.has(key)) map.set(key, account);
      }
    }
    return map;
  };

  const commit = (raw: string, keepOpen = false): boolean => {
    const current = items();
    const tokens = raw.split(/[,\s]+/).map(token => token.trim()).filter(Boolean);
    if (tokens.length === 0) {
      draft.set("");
      draftError.set(false);
      if (!keepOpen) adding.set(false);
      return true;
    }
    const next = [...current];
    const seen = new Set(current.map(entry => entry.toLowerCase()));
    const invalidTokens: string[] = [];
    for (const token of tokens) {
      if (!isValidChatUserId(token) || next.length >= MAX_USER_ITEMS) {
        invalidTokens.push(token);
        continue;
      }
      const key = token.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        next.push(token);
      }
    }
    if (next.length !== current.length) props.onChange(next);
    draft.set(invalidTokens.join(" "));
    draftError.set(invalidTokens.length > 0);
    if (invalidTokens.length === 0 && !keepOpen) adding.set(false);
    return invalidTokens.length === 0;
  };

  const remove = (target: string) => {
    props.onChange(items().filter(item => item !== target));
  };

  const pickerEntries = (): PickerEntry[] => {
    const entries: PickerEntry[] = [];
    const selected = selectedKeys();
    const accByUid = accountByUserId();

    if (pickMode() === "access") {
      for (const binding of bindings()) {
        const account = binding.account.trim();
        if (!account || selected.has(account.toLowerCase())) continue;
        entries.push({
          id: `account:${account}`,
          label: `${account} (${t("channelChatMemberBoundTag", { count: binding.userIds.length })})`,
          onSelect: () => {
            const current = items();
            if (current.length < MAX_USER_ITEMS && !selectedKeys().has(account.toLowerCase())) {
              props.onChange([...current, account]);
            }
          },
        });
      }
    }

    for (const member of members()) {
      const memberKey = member.senderId.toLowerCase();
      const boundAccount = accByUid.get(memberKey) ?? member.boundAccount;
      if (pickMode() === "member_id") {
        if (selected.has(memberKey) || props.excludedMemberIds?.has(memberKey)) continue;
      } else {
        if (selected.has(memberKey)) continue;
        if (boundAccount && selected.has(boundAccount.toLowerCase())) continue;
      }
      const targetValue = pickMode() === "access" && boundAccount ? boundAccount : member.senderId;
      const scopeLabel = member.scope === "direct"
        ? t("channelChatMemberDirect")
        : (member.chatTitle ? sanitizeChatTitle(member.chatTitle, formatShortMemberId(member.chatId)) : formatShortMemberId(member.chatId));
      const hasNickname = Boolean(member.senderName && member.senderName !== member.senderId);
      const displayName = hasNickname ? member.senderName : formatShortMemberId(member.senderId);
      const tags: string[] = [];
      if (boundAccount) tags.push(t("channelChatMemberBoundTo", { account: boundAccount }));
      if (member.lastDroppedReason === "user_not_allowed") tags.push(t("channelChatMemberDropped"));
      const tagSuffix = tags.length > 0 ? ` [${tags.join(" · ")}]` : "";
      entries.push({
        id: `member:${member.senderId}`,
        label: `${displayName}${tagSuffix} · ${formatShortMemberId(member.senderId)} · ${scopeLabel}`,
        onSelect: () => {
          const current = items();
          if (current.length >= MAX_USER_ITEMS) return;
          if (!selectedKeys().has(targetValue.toLowerCase())) {
            const next = [...current, targetValue];
            if (props.onSelectMember) props.onSelectMember(member, next);
            else props.onChange(next);
          }
        },
      });
    }

    if (entries.length === 0) {
      entries.push({
        id: "empty",
        disabled: true,
        label: t("channelChatMemberPickerEmpty"),
      });
    }
    return entries;
  };

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Each of={items()} key={id => id}>
          {userId => {
            const key = () => userId().toLowerCase();
            const matchedMember = () => memberById().get(key());
            const matchedBinding = () => (pickMode() === "access" ? bindingByAccount().get(key()) : undefined);
            const hasNickname = () => {
              const m = matchedMember();
              return Boolean(m && m.senderName && m.senderName !== m.senderId);
            };
            return (
              <View
                style={{
                  height: 28,
                  maxWidth: "100%",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.raised,
                  paddingLeft: 10,
                  paddingRight: 6,
                }}
              >
                <If
                  when={!!matchedBinding()}
                  else={
                    <If
                      when={hasNickname()}
                      else={
                        <Text
                          style={{
                            fontSize: 12,
                            color: colors.text,
                            fontFamily: "monospace",
                            numberOfLines: 1,
                          }}
                        >
                          {formatShortMemberId(userId())}
                        </Text>
                      }
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "baseline",
                          gap: 6,
                          flexShrink: 1,
                          minWidth: 0,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "500",
                            color: colors.text,
                            numberOfLines: 1,
                            flexShrink: 1,
                          }}
                        >
                          {matchedMember()!.senderName}
                        </Text>
                        <Text
                          style={{
                            fontSize: 12,
                            color: colors.faint,
                            fontVariant: ["tabular-nums"],
                            flexShrink: 0,
                          }}
                        >
                          {formatShortMemberId(userId())}
                        </Text>
                      </View>
                    </If>
                  }
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flexShrink: 1,
                      minWidth: 0,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "500",
                        color: colors.text,
                        numberOfLines: 1,
                      }}
                    >
                      {userId()}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.faint, flexShrink: 0 }}>
                      {t("channelChatMemberBoundTag", { count: matchedBinding()!.userIds.length })}
                    </Text>
                  </View>
                </If>
                <Press
                  disabled={props.disabled}
                  onPress={() => remove(userId())}
                  accessibilityLabel={t("settingAdministratorsRemove", { name: userId() })}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 4,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon name="close" size={11} tint={colors.faint} />
                </Press>
              </View>
            );
          }}
        </Each>

        <If when={!props.administratorMode}>
          <If when={adding()} else={
            <Press
              disabled={props.disabled || items().length >= MAX_USER_ITEMS}
              onPress={() => adding.set(true)}
              style={{
                height: 28,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: colors.border,
                backgroundColor: "transparent",
                paddingHorizontal: 10,
              }}
            >
              <Icon name="plus" size={12} tint={colors.muted} />
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("settingAdministratorsAdd")}</Text>
            </Press>
          }>
            <Input
              {...inputLook({ invalid: draftError() })}
              value={draft()}
              autoFocus
              disabled={props.disabled}
              autoComplete="off"
              placeholder={props.placeholder ?? t("channelChatUserPlaceholder")}
              style={[
                inputLook({ invalid: draftError() }).style,
                {
                  width: 192,
                  height: 28,
                  fontSize: 12,
                  borderColor: draftError() ? smColor("red") : smColor("blue"),
                },
              ]}
              onCompositionChange={({ composing: c }) => composing.set(c)}
              onChange={({ value }) => {
                if (!composing() && /[,\s]$/.test(value)) {
                  commit(value, true);
                  return;
                }
                draft.set(value);
                draftError.set(false);
              }}
              onSubmit={() => commit(draft(), false)}
              onBlur={() => commit(draft(), false)}
            />
          </If>
        </If>

        <If when={props.administratorMode !== "remove"}>
          <Menu margin={8} offset={4} {...menuPopup()} trigger={
            <DropdownButton
              size="small"
              variant="secondary"
              label={t("channelChatPickMember")}
              disabled={props.disabled || items().length >= (props.administratorMode ? 100 : MAX_USER_ITEMS)}
              style={{ height: 28, borderRadius: 8 }}
            />
          }>
            <Each of={pickerEntries()} key={e => e.id}>
              {entry => (
                <MenuAction
                  label={entry().label}
                  disabled={entry().disabled}
                  onSelect={() => entry().onSelect?.()}
                />
              )}
            </Each>
          </Menu>
        </If>
      </View>

      <If when={draftError()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{t("channelChatUserInvalid")}</Text>
      </If>
    </View>
  );
}
