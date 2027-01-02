/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-user-bindings.tsx */
import { Text, View } from "nsh";
import { Button, colors, Input, inputLook } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatUserBinding } from "../../../../types/chat";
import { type ChatMemberOption, ChatUserList, isValidChatUserId } from "./chat-user-list";

const MAX_BINDINGS = 200;
const MAX_ACCOUNT_LENGTH = 128;

export interface ChatUserBindingDraft {
  key: string;
  account: string;
  userIds: string[];
}

let bindingDraftCounter = 0;
function nextBindingKey(): string {
  bindingDraftCounter += 1;
  return `binding-${bindingDraftCounter}`;
}

export function isValidAccountName(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_ACCOUNT_LENGTH && !/[\s,]/.test(trimmed);
}

export function toBindingDrafts(bindings?: readonly ChatUserBinding[]): ChatUserBindingDraft[] {
  return (bindings ?? []).map((item, index) => ({
    key: `saved-${index}-${item.account}`,
    account: item.account,
    userIds: [...item.userIds],
  }));
}

export function areBindingDraftsValid(rows: readonly ChatUserBindingDraft[]): boolean {
  if (rows.length > MAX_BINDINGS) return false;
  const seenAccounts = new Set<string>();
  const seenIds = new Set<string>();
  for (const row of rows) {
    const account = row.account.trim();
    if (!isValidAccountName(account)) return false;
    const accountKey = account.toLowerCase();
    if (seenAccounts.has(accountKey)) return false;
    seenAccounts.add(accountKey);

    const userIds = row.userIds.map(item => item.trim()).filter(Boolean);
    if (userIds.length === 0) return false;
    for (const userId of userIds) {
      if (!isValidChatUserId(userId)) return false;
      const idKey = userId.toLowerCase();
      if (seenIds.has(idKey)) return false;
      seenIds.add(idKey);
    }
  }
  return true;
}

export function fromBindingDrafts(rows: readonly ChatUserBindingDraft[]): ChatUserBinding[] {
  return rows
    .map(row => ({
      account: row.account.trim(),
      userIds: row.userIds.map(item => item.trim()).filter(Boolean),
    }))
    .filter(row => row.account.length > 0 && row.userIds.length > 0);
}

export function ChatUserBindings(props: {
  rows: ChatUserBindingDraft[];
  members: readonly ChatMemberOption[];
  disabled: boolean;
  onChange: (next: ChatUserBindingDraft[]) => void;
}) {
  const { t } = useTranslation();

  const addRow = () => {
    props.onChange([
      ...props.rows,
      {
        key: nextBindingKey(),
        account: "",
        userIds: [],
      },
    ]);
  };

  const updateRow = (key: string, patch: Partial<ChatUserBindingDraft>) => {
    props.onChange(props.rows.map(row => (row.key === key ? { ...row, ...patch } : row)));
  };

  const removeRow = (key: string) => {
    props.onChange(props.rows.filter(row => row.key !== key));
  };

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatBindingsTitle")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatBindingsHelp")}</Text>
        </View>
        <Button
          size="small"
          variant="secondary"
          disabled={props.disabled || props.rows.length >= MAX_BINDINGS}
          icon="plus"
          label={t("channelChatBindingAdd")}
          onPress={addRow}
        />
      </View>

      <If when={props.rows.length > 0} else={
        <View style={{
          borderRadius: 12,
          borderWidth: 1,
          borderStyle: "dashed",
          borderColor: colors.border,
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("channelChatBindingsEmpty")}</Text>
        </View>
      }>
        <View style={{ gap: 10 }}>
          <Each of={props.rows} key={r => r.key}>
            {row => {
              const accountInvalid = () => {
                const accountTrimmed = row().account.trim();
                const accountDuplicate = Boolean(
                  accountTrimmed
                  && props.rows.some(other => other.key !== row().key && other.account.trim().toLowerCase() === accountTrimmed.toLowerCase()),
                );
                return !isValidAccountName(row().account) || accountDuplicate;
              };
              const otherBoundIds = () => {
                const set = new Set<string>();
                for (const other of props.rows) {
                  if (other.key === row().key) continue;
                  for (const userId of other.userIds) {
                    const key = userId.trim().toLowerCase();
                    if (key) set.add(key);
                  }
                }
                return set;
              };
              return (
                <View
                  style={{
                    gap: 10,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.raised,
                    padding: 12,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      alignItems: "flex-end",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 176, gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>
                        {t("channelChatBindingAccountLabel")}
                      </Text>
                      <Input
                        {...inputLook({ invalid: accountInvalid() })}
                        value={row().account}
                        disabled={props.disabled}
                        placeholder={t("channelChatBindingAccountPlaceholder")}
                        autoComplete="off"
                        maxLength={MAX_ACCOUNT_LENGTH}
                        style={[inputLook({ invalid: accountInvalid() }).style, { fontSize: 12, height: 32 }]}
                        onChange={({ value }) => updateRow(row().key, { account: value })}
                      />
                    </View>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={props.disabled}
                      label={t("channelChatBindingRemove")}
                      onPress={() => removeRow(row().key)}
                    />
                  </View>

                  <View style={{ gap: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>
                      {t("channelChatBindingIdsLabel")}
                    </Text>
                    <ChatUserList
                      id={`binding-${row().key}-ids`}
                      value={row().userIds}
                      disabled={props.disabled}
                      describedBy="binding-help"
                      members={props.members}
                      placeholder={t("channelChatBindingIdPlaceholder")}
                      pickMode="member_id"
                      excludedMemberIds={otherBoundIds()}
                      onSelectMember={(member, nextUserIds) => {
                        if (!row().account.trim() && member.senderName !== member.senderId && isValidAccountName(member.senderName)) {
                          updateRow(row().key, { account: member.senderName, userIds: nextUserIds });
                        } else {
                          updateRow(row().key, { userIds: nextUserIds });
                        }
                      }}
                      onChange={userIds => updateRow(row().key, { userIds })}
                    />
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}
