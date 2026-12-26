/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-advanced-tab.tsx */
import { Text, View } from "nsh";
import { colors, Input, inputLook, SmSwitch } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatObserverConfig } from "../../../../types/chat";
import type { ChatConfigFormDraft, ChatFormValidation } from "./chat-model";
import { Section } from "./section";

function NumberRow(props: {
  label: string;
  help: string;
  value: number;
  invalid: boolean;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  return (
    <View style={{
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 14,
    }}>
      <View style={{ flex: 1, minWidth: 208, gap: 2 }}>
        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{props.label}</Text>
        <Text style={{ fontSize: 11, lineHeight: 16, color: colors.muted }}>{props.help}</Text>
      </View>
      <Input
        {...inputLook({ invalid: props.invalid })}
        disabled={props.disabled}
        value={Number.isFinite(props.value) ? String(props.value) : ""}
        style={[
          inputLook({ invalid: props.invalid }).style,
          { width: 112, height: 32, fontSize: 12, fontVariant: ["tabular-nums"], flexShrink: 0 },
        ]}
        onChange={({ value }) => props.onChange(value.trim() === "" ? Number.NaN : Number(value.trim()))}
      />
    </View>
  );
}

export function ChatAdvancedTab(props: {
  disabled: boolean;
  hasGroup: boolean;
  form: ChatConfigFormDraft;
  validation: ChatFormValidation;
  onEditForm: (patch: Partial<ChatConfigFormDraft>) => void;
  onEditObserver: (patch: Partial<Omit<ChatObserverConfig, "criteria">>) => void;
}) {
  const { t } = useTranslation();

  return (
    <View style={{ gap: 16 }}>
      <Section title={t("channelChatTimingTitle")} description={t("channelChatAdvancedHint")}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatQuietHours")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatQuietHoursHelp")}</Text>
            </View>
            <SmSwitch
              checked={props.form.quietHoursEnabled}
              disabled={props.disabled}
              label={t("channelChatQuietHours")}
              onChange={quietHoursEnabled => props.onEditForm({ quietHoursEnabled })}
            />
          </View>
          <If when={props.form.quietHoursEnabled}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 }}>
              <Input
                {...inputLook({ invalid: !props.validation.quietHoursValid })}
                value={props.form.quietHoursStart}
                disabled={props.disabled}
                placeholder="22:00"
                style={[inputLook({ invalid: !props.validation.quietHoursValid }).style, { width: 96, height: 32, fontSize: 12, fontFamily: "monospace" }]}
                onChange={({ value }) => props.onEditForm({ quietHoursStart: value })}
              />
              <Text style={{ fontSize: 12, color: colors.faint }}>–</Text>
              <Input
                {...inputLook({ invalid: !props.validation.quietHoursValid })}
                value={props.form.quietHoursEnd}
                disabled={props.disabled}
                placeholder="09:00"
                style={[inputLook({ invalid: !props.validation.quietHoursValid }).style, { width: 96, height: 32, fontSize: 12, fontFamily: "monospace" }]}
                onChange={({ value }) => props.onEditForm({ quietHoursEnd: value })}
              />
            </View>
          </If>
        </View>

        <NumberRow
          label={`${t("channelChatInboundDebounce")} (${t("settingSecondsUnit")})`}
          help={t("channelChatInboundDebounceHelp")}
          value={props.form.inboundDebounceSeconds}
          invalid={!props.validation.debounceValid}
          disabled={props.disabled}
          onChange={inboundDebounceSeconds => props.onEditForm({ inboundDebounceSeconds })}
        />
      </Section>

      <If when={props.hasGroup}>
        <Section title={t("channelChatObserverThresholdsTitle")}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverEnabled")}</Text>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.muted }}>{t("channelChatObserverEnabledHelp")}</Text>
            </View>
            <SmSwitch
              checked={props.form.observer.enabled}
              disabled={props.disabled}
              label={t("channelChatObserverEnabled")}
              onChange={enabled => props.onEditObserver({ enabled })}
            />
          </View>

          <View style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingTop: 14,
          }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatKeywordBypassCooldown")}</Text>
              <Text style={{ fontSize: 11, lineHeight: 16, color: colors.muted }}>{t("channelChatKeywordBypassCooldownHelp")}</Text>
            </View>
            <SmSwitch
              checked={props.form.observer.keywordBypassCooldown ?? true}
              disabled={props.disabled}
              label={t("channelChatKeywordBypassCooldown")}
              onChange={keywordBypassCooldown => props.onEditObserver({ keywordBypassCooldown })}
            />
          </View>

          <NumberRow
            label={`${t("channelChatKeywordCoalesce")} (${t("settingSecondsUnit")})`}
            help={t("channelChatKeywordCoalesceHelp")}
            value={props.form.observer.keywordCoalesceSeconds ?? 3}
            invalid={!props.validation.coalesceValid}
            disabled={props.disabled}
            onChange={keywordCoalesceSeconds => props.onEditObserver({ keywordCoalesceSeconds })}
          />

          <NumberRow
            label={`${t("channelChatPassiveInterval")} (${t("settingSecondsUnit")})`}
            help={t("channelChatPassiveIntervalHelp")}
            value={props.form.passiveIntervalSeconds}
            invalid={!props.validation.intervalValid}
            disabled={props.disabled}
            onChange={passiveIntervalSeconds => props.onEditForm({ passiveIntervalSeconds, scenarioPreset: "custom" })}
          />

          <NumberRow
            label={`${t("channelChatPassiveCount")} (${t("channelChatMessagesUnit")})`}
            help={t("channelChatPassiveCountHelp")}
            value={props.form.passiveMessageCount}
            invalid={!props.validation.countValid}
            disabled={props.disabled}
            onChange={passiveMessageCount => props.onEditForm({ passiveMessageCount, scenarioPreset: "custom" })}
          />

          <NumberRow
            label={`${t("channelChatObserverQuietSeconds")} (${t("settingSecondsUnit")})`}
            help={t("channelChatObserverQuietSecondsHelp")}
            value={props.form.observer.quietSeconds}
            invalid={!props.validation.quietValid}
            disabled={props.disabled}
            onChange={quietSeconds => props.onEditObserver({ quietSeconds })}
          />

          <NumberRow
            label={`${t("channelChatObserverForceCount")} (${t("channelChatMessagesUnit")})`}
            help={t("channelChatObserverForceCountHelp")}
            value={props.form.observer.forceMessageCount}
            invalid={!props.validation.forceCountValid}
            disabled={props.disabled}
            onChange={forceMessageCount => props.onEditObserver({ forceMessageCount })}
          />

          <NumberRow
            label={`${t("channelChatObserverForceWait")} (${t("settingSecondsUnit")})`}
            help={t("channelChatObserverForceWaitHelp")}
            value={props.form.observer.forceWaitSeconds}
            invalid={!props.validation.forceWaitValid}
            disabled={props.disabled}
            onChange={forceWaitSeconds => props.onEditObserver({ forceWaitSeconds })}
          />

          <NumberRow
            label={`${t("channelChatObserverCooldown")} (${t("settingSecondsUnit")})`}
            help={t("channelChatObserverCooldownHelp")}
            value={props.form.observer.cooldownSeconds}
            invalid={!props.validation.cooldownValid}
            disabled={props.disabled}
            onChange={cooldownSeconds => props.onEditObserver({ cooldownSeconds })}
          />

          <NumberRow
            label={`${t("channelChatObserverBudget")} (${t("channelChatObserverCallsUnit")})`}
            help={t("channelChatObserverBudgetHelp")}
            value={props.form.observer.hourlyBudget}
            invalid={!props.validation.budgetValid}
            disabled={props.disabled}
            onChange={hourlyBudget => props.onEditObserver({ hourlyBudget })}
          />
        </Section>
      </If>
    </View>
  );
}
