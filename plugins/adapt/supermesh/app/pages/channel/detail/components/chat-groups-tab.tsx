/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-groups-tab.tsx */
import { Text, View } from "nsh";
import {
  colors,
  DropdownButton,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Press,
  Segmented,
  smColor,
  SmSwitch,
  Tag,
} from "../../../../components/primitives";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatChannelId, ChatGroupListenMode, ChatObserverCriteria, PassiveTicketPolicy } from "../../../../types/chat";
import {
  ChatGroupOverrides,
  type ChatProjectOption,
  MAX_OBSERVER_INSTRUCTIONS_LENGTH,
  ObserverTopicList,
} from "./chat-groups";
import type { ChatConfigFormDraft, ScenarioPresetId } from "./chat-model";
import { Section } from "./section";

const SCENARIO_PRESETS = [
  { id: "quiet", title: "channelPresetQuiet", desc: "channelPresetQuietDesc" },
  { id: "smart", title: "channelPresetSmart", desc: "channelPresetSmartDesc" },
  { id: "active", title: "channelPresetActive", desc: "channelPresetActiveDesc" },
] as const;

export function ChatGroupsTab(props: {
  channelId: ChatChannelId;
  disabled: boolean;
  form: ChatConfigFormDraft;
  instructionsValid: boolean;
  rooms?: readonly { chatId: string; name: string }[];
  projects: readonly ChatProjectOption[];
  onApplyPreset: (preset: ScenarioPresetId) => void;
  onEditForm: (patch: Partial<ChatConfigFormDraft>) => void;
  onEditObserverCriteria: (patch: Partial<ChatObserverCriteria>) => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const compact = () => ctx.contentWidth() < 540;

  const listenModeTabs = () => [
    { value: "all" as ChatGroupListenMode, label: t("channelChatGroupListenAll") },
    { value: "allowlist" as ChatGroupListenMode, label: t("channelChatGroupListenAllowlist") },
  ];

  const policyLabel = () =>
    t(props.form.passiveTicketPolicy === "auto_create" ? "channelChatPolicyAutoCreate" : "channelChatPolicyRequireApproval");

  return (
    <View style={{ gap: 16 }}>
      <Section title={t("channelPresetTitle")} description={t("channelPresetDescription")}>
        <View style={{ flexDirection: compact() ? "column" : "row", gap: 10 }}>
          <Each of={[...SCENARIO_PRESETS]} key={p => p.id}>
            {preset => {
              const active = () => props.form.scenarioPreset === preset().id;
              return (
                <Press
                  disabled={props.disabled}
                  onPress={() => props.onApplyPreset(preset().id)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    gap: 4,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: active() ? smColor("blue") : colors.border,
                    backgroundColor: active() ? colors.well : colors.surface,
                    padding: 12,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t(preset().title)}</Text>
                  <Text style={{ fontSize: 11, lineHeight: 16, color: colors.muted }}>{t(preset().desc)}</Text>
                </Press>
              );
            }}
          </Each>
        </View>

        <View style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: 16,
        }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatPassiveEnabled")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatPassiveEnabledHelp")}</Text>
          </View>
          <SmSwitch
            checked={props.form.passiveGroupEnabled}
            disabled={props.disabled}
            label={t("channelChatPassiveEnabled")}
            onChange={passiveGroupEnabled => props.onEditForm({ passiveGroupEnabled, scenarioPreset: "custom" })}
          />
        </View>

        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: 16,
        }}>
          <View style={{ flex: 1, minWidth: 208, gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatTicketPolicy")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatTicketPolicyHelp")}</Text>
          </View>
          <Menu margin={8} offset={4} {...menuPopup()} trigger={
            <DropdownButton
              size="small"
              variant="secondary"
              label={policyLabel()}
              disabled={props.disabled}
            />
          }>
            <MenuAction
              label={`${t("channelChatPolicyRequireApproval")} — ${t("channelChatPolicyRequireApprovalDesc")}`}
              checked={props.form.passiveTicketPolicy === "require_approval"}
              onSelect={() => props.onEditForm({ passiveTicketPolicy: "require_approval" as PassiveTicketPolicy })}
            />
            <MenuAction
              label={`${t("channelChatPolicyAutoCreate")} — ${t("channelChatPolicyAutoCreateDesc")}`}
              checked={props.form.passiveTicketPolicy === "auto_create"}
              onSelect={() => props.onEditForm({ passiveTicketPolicy: "auto_create" as PassiveTicketPolicy })}
            />
          </Menu>
        </View>
      </Section>

      <Section title={t("channelChatObserverTitle")} description={t("channelChatObserverDescription")}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatTriggerKeywords")}</Text>
            <Tag tone="info">{t("settingAgentMaintainedBadge")}</Tag>
          </View>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t("channelChatTriggerKeywordsHelp")}
          </Text>
          <ObserverTopicList
            id="observer-trigger-keywords"
            value={props.form.observer.criteria.triggerKeywords ?? []}
            disabled={props.disabled}
            describedBy="trigger-keywords-help"
            onChange={triggerKeywords => props.onEditObserverCriteria({ triggerKeywords })}
          />
        </View>

        <View style={{
          flexDirection: compact() ? "column" : "row",
          gap: 16,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: 16,
        }}>
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatObserverFocusTopics")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatObserverFocusTopicsHelp")}</Text>
            </View>
            <ObserverTopicList
              id="observer-focus-topics"
              value={props.form.observer.criteria.focusTopics}
              disabled={props.disabled}
              describedBy="focus-topics-help"
              onChange={focusTopics => props.onEditObserverCriteria({ focusTopics })}
            />
          </View>

          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatObserverIgnoreTopics")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatObserverIgnoreTopicsHelp")}</Text>
            </View>
            <ObserverTopicList
              id="observer-ignore-topics"
              value={props.form.observer.criteria.ignoreTopics}
              disabled={props.disabled}
              describedBy="ignore-topics-help"
              onChange={ignoreTopics => props.onEditObserverCriteria({ ignoreTopics })}
            />
          </View>
        </View>

        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatObserverInstructions")}</Text>
          <Input
            {...inputLook({ multiline: true, invalid: !props.instructionsValid })}
            multiline
            maxLength={MAX_OBSERVER_INSTRUCTIONS_LENGTH}
            disabled={props.disabled}
            placeholder={t("channelChatObserverInstructionsPlaceholder")}
            value={props.form.observer.criteria.instructions}
            style={[inputLook({ multiline: true, invalid: !props.instructionsValid }).style, { minHeight: 72, fontSize: 12, lineHeight: 18 }]}
            onChange={({ value }) => props.onEditObserverCriteria({ instructions: value })}
          />
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t("channelChatObserverInstructionsHelp")}
          </Text>
        </View>
      </Section>

      <Section title={t("channelChatGroupsTitle")} description={t("channelChatGroupsDescription")}>
        <View style={{ gap: 8, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 16 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatGroupListenMode")}</Text>
          <View style={{ alignSelf: "flex-start" }}>
            <Segmented
              size="small"
              options={listenModeTabs()}
              value={props.form.groupListenMode}
              onChange={groupListenMode => props.onEditForm({ groupListenMode })}
            />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t(props.form.groupListenMode === "allowlist" ? "channelChatGroupListenAllowlistHelp" : "channelChatGroupListenAllHelp")}
          </Text>
        </View>

        <ChatGroupOverrides
          kind={props.channelId}
          rooms={props.rooms}
          listenMode={props.form.groupListenMode}
          rows={props.form.groups}
          projects={props.projects}
          disabled={props.disabled}
          onChange={groups => props.onEditForm({ groups })}
        />
      </Section>
    </View>
  );
}
