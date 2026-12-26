/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-access-tab.tsx */
import { Text, View } from "nsh";
import { ChatAdminBind } from "../../../../components/chat-admin-bind";
import { InlineChoiceMenu } from "../../../../components/inline-choice-menu";
import { colors } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatChannelId, ChatMemberPermission, ChatUserBinding } from "../../../../types/chat";
import type { ChatConfigFormDraft } from "./chat-model";
import { ChatUserBindings } from "./chat-user-bindings";
import { type ChatMemberOption, ChatUserList } from "./chat-user-list";
import { Section } from "./section";

export function ChatAccessTab(props: {
  channelId: ChatChannelId;
  disabled: boolean;
  hasGroup: boolean;
  form: ChatConfigFormDraft;
  knownMembers: readonly ChatMemberOption[];
  effectiveBindings: readonly ChatUserBinding[];
  onEditForm: (patch: Partial<ChatConfigFormDraft>) => void;
  onAdminBound: (bound: { boundSenderId?: string; account?: string }) => void;
}) {
  const { t } = useTranslation();

  const permissionOptions = (): readonly { id: ChatMemberPermission; label: string }[] => [
    { id: "disabled", label: t("channelChatMemberPermissionDisabled") },
    { id: "chat_only", label: t("channelChatMemberPermissionChatOnly") },
    { id: "readonly", label: t("channelChatMemberPermissionReadonly") },
    { id: "propose", label: t("channelChatMemberPermissionPropose") },
  ];

  return (
    <Section title={t("channelChatAccessTitle")} description={t("channelChatAccessDescription")}>
      <If when={props.hasGroup}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingBottom: 16,
        }}>
          <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatMemberPermission")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatMemberPermissionHelp")}</Text>
          </View>
          <InlineChoiceMenu
            label={t("channelChatMemberPermission")}
            value={props.form.memberPermission}
            options={permissionOptions()}
            disabled={props.disabled}
            onChange={memberPermission => props.onEditForm({ memberPermission })}
          />
        </View>
      </If>

      <ChatAdminBind
        channelId={props.channelId}
        disabled={props.disabled}
        onBound={props.onAdminBound}
      />

      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatAllowUsers")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatAllowUsersHelp")}</Text>
        </View>
        <ChatUserList
          id="allow-users"
          value={props.form.allowUsers}
          disabled={props.disabled}
          describedBy="allow-help"
          members={props.knownMembers}
          bindings={props.effectiveBindings}
          onChange={allowUsers => props.onEditForm({ allowUsers })}
        />
      </View>

      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatDenyUsers")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatDenyUsersHelp")}</Text>
        </View>
        <ChatUserList
          id="deny-users"
          value={props.form.denyUsers}
          disabled={props.disabled}
          describedBy="deny-help"
          members={props.knownMembers}
          bindings={props.effectiveBindings}
          onChange={denyUsers => props.onEditForm({ denyUsers })}
        />
      </View>

      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
        <ChatUserBindings
          rows={props.form.bindings}
          members={props.knownMembers}
          disabled={props.disabled}
          onChange={bindings => props.onEditForm({ bindings })}
        />
      </View>
    </Section>
  );
}
