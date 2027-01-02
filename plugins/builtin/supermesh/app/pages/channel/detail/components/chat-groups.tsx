/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-groups.tsx */
import { Scroll, signal, Text, View, windowSize } from "nsh";
import { Empty } from "../../../../components/empty";
import { InlineChoiceMenu } from "../../../../components/inline-choice-menu";
import {
  Button,
  colors,
  DropdownButton,
  Icon,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Modal,
  Press,
  smColor,
  SmSwitch,
  Tag,
} from "../../../../components/primitives";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useTranslation } from "../../../../hooks/use-translation";
import type {
  ChatChannelId,
  ChatGroupListenMode,
  ChatGroupMemberPermission,
  ChatGroupOverride,
  ChatGroupScenarioPreset,
  ChatPersonaMode,
  PassiveTicketPolicy,
} from "../../../../types/chat";
import { middleEllipsis } from "../../../../utils/display";

export type TriStateChoice = "inherit" | "on" | "off";
export type PolicyChoice = "inherit" | PassiveTicketPolicy;

export interface ChatProjectOption {
  id: string;
  name: string;
}

export interface ChatGroupDraft {
  key: string;
  chatId: string;
  name: string;
  enabled: boolean;
  scenarioPreset: ChatGroupScenarioPreset;
  directEnabled: TriStateChoice;
  memberPermission: ChatGroupMemberPermission;
  passiveGroupEnabled: TriStateChoice;
  passiveIntervalSeconds: string;
  passiveMessageCount: string;
  passiveTicketPolicy: PolicyChoice;
  defaultProjectId: string;
  chatPersonaMode: ChatPersonaMode;
  chatPersona: string;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  observerInstructions: string;
  observerFocusTopics: string[];
  observerIgnoreTopics: string[];
  observerTriggerKeywords: string[];
}

export const MAX_CHAT_INTERVAL_SECONDS = 86_400;
export const MAX_CHAT_MESSAGE_COUNT = 1_000;
export const MAX_OBSERVER_QUIET_SECONDS = 3_600;
export const MAX_OBSERVER_FORCE_MESSAGE_COUNT = 1_000;
export const MAX_OBSERVER_FORCE_WAIT_SECONDS = 86_400;
export const MAX_OBSERVER_COOLDOWN_SECONDS = 86_400;
export const MAX_OBSERVER_HOURLY_BUDGET = 1_000;
export const MAX_OBSERVER_INSTRUCTIONS_LENGTH = 2_000;
export const MAX_CHAT_PERSONA_LENGTH = 2_000;
export const MAX_OBSERVER_TOPICS = 50;
export const MAX_OBSERVER_TOPIC_LENGTH = 100;

export function isTopicListValid(items: readonly string[]): boolean {
  const normalized = items.map(item => item.trim()).filter(Boolean);
  return normalized.length <= MAX_OBSERVER_TOPICS
    && normalized.every(item => item.length > 0 && item.length <= MAX_OBSERVER_TOPIC_LENGTH);
}

let draftCounter = 0;
function nextRowKey(): string {
  draftCounter += 1;
  return `group-${draftCounter}`;
}

export function toGroupDrafts(groups: readonly ChatGroupOverride[]): ChatGroupDraft[] {
  return groups.map((group, index) => ({
    key: `saved-${index}-${group.chatId}`,
    chatId: group.chatId,
    name: group.name ?? "",
    enabled: group.enabled !== false,
    scenarioPreset:
      group.scenarioPreset
      ?? (group.passiveGroupEnabled !== undefined || group.passiveIntervalSeconds !== undefined || group.passiveMessageCount !== undefined
        ? "custom"
        : "inherit"),
    directEnabled: group.directEnabled === undefined ? "inherit" : group.directEnabled ? "on" : "off",
    memberPermission:
      group.memberPermission
      ?? (group.publicGroupChatEnabled === undefined ? "inherit" : group.publicGroupChatEnabled ? "propose" : "disabled"),
    passiveGroupEnabled: group.passiveGroupEnabled === undefined ? "inherit" : group.passiveGroupEnabled ? "on" : "off",
    passiveIntervalSeconds: group.passiveIntervalSeconds !== undefined ? String(group.passiveIntervalSeconds) : "",
    passiveMessageCount: group.passiveMessageCount !== undefined ? String(group.passiveMessageCount) : "",
    passiveTicketPolicy: group.passiveTicketPolicy ?? "inherit",
    defaultProjectId: group.defaultProjectId ?? "",
    chatPersonaMode: group.chatPersonaMode ?? (group.chatPersona?.trim() ? "override" : "inherit"),
    chatPersona: group.chatPersona ?? "",
    quietHoursEnabled: Boolean(group.quietHours?.enabled),
    quietHoursStart: group.quietHours?.start ?? "22:00",
    quietHoursEnd: group.quietHours?.end ?? "09:00",
    observerInstructions: group.observerCriteria?.instructions ?? "",
    observerFocusTopics: [...(group.observerCriteria?.focusTopics ?? [])],
    observerIgnoreTopics: [...(group.observerCriteria?.ignoreTopics ?? [])],
    observerTriggerKeywords: [...(group.observerCriteria?.triggerKeywords ?? [])],
  }));
}

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isQuietHoursValid(enabled: boolean, start: string, end: string): boolean {
  if (!enabled) return true;
  return HHMM_RE.test(start.trim()) && HHMM_RE.test(end.trim());
}

function isOptionalWholeNumberInRange(raw: string, max: number): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (!/^\d+$/.test(trimmed)) return false;
  const value = Number(trimmed);
  return Number.isInteger(value) && value >= 0 && value <= max;
}

export function isGroupDraftValid(row: ChatGroupDraft): boolean {
  const chatId = row.chatId.trim();
  if (!chatId || /\s/.test(chatId) || chatId.length > 256) return false;
  if (row.defaultProjectId.trim().length > 256) return false;
  if (row.chatPersona.trim().length > MAX_CHAT_PERSONA_LENGTH) return false;
  if (!isQuietHoursValid(row.quietHoursEnabled, row.quietHoursStart, row.quietHoursEnd)) return false;
  if (row.observerInstructions.trim().length > MAX_OBSERVER_INSTRUCTIONS_LENGTH) return false;
  if (
    !isTopicListValid(row.observerFocusTopics)
    || !isTopicListValid(row.observerIgnoreTopics)
    || !isTopicListValid(row.observerTriggerKeywords)
  ) {
    return false;
  }
  return isOptionalWholeNumberInRange(row.passiveIntervalSeconds, MAX_CHAT_INTERVAL_SECONDS)
    && isOptionalWholeNumberInRange(row.passiveMessageCount, MAX_CHAT_MESSAGE_COUNT);
}

export function areGroupDraftsValid(rows: readonly ChatGroupDraft[]): boolean {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isGroupDraftValid(row)) return false;
    const id = row.chatId.trim();
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

export function fromGroupDrafts(rows: readonly ChatGroupDraft[]): ChatGroupOverride[] {
  return rows.map((row) => {
    const out: ChatGroupOverride = {
      chatId: row.chatId.trim(),
      enabled: row.enabled,
    };
    if (row.name.trim()) out.name = row.name.trim();
    if (row.scenarioPreset !== "inherit") out.scenarioPreset = row.scenarioPreset;
    if (row.directEnabled !== "inherit") out.directEnabled = row.directEnabled === "on";
    if (row.memberPermission !== "inherit") {
      out.memberPermission = row.memberPermission;
      out.publicGroupChatEnabled = row.memberPermission !== "disabled";
    }
    if (row.defaultProjectId.trim()) out.defaultProjectId = row.defaultProjectId.trim();
    if (row.scenarioPreset === "custom") {
      if (row.passiveGroupEnabled !== "inherit") out.passiveGroupEnabled = row.passiveGroupEnabled === "on";
      if (row.passiveIntervalSeconds.trim() !== "") out.passiveIntervalSeconds = Number(row.passiveIntervalSeconds.trim());
      if (row.passiveMessageCount.trim() !== "") out.passiveMessageCount = Number(row.passiveMessageCount.trim());
    }
    if (row.passiveTicketPolicy !== "inherit") out.passiveTicketPolicy = row.passiveTicketPolicy;
    if (row.chatPersonaMode !== "inherit") {
      out.chatPersonaMode = row.chatPersonaMode;
      if (row.chatPersona.trim()) out.chatPersona = row.chatPersona.trim();
    }
    if (row.quietHoursEnabled && isQuietHoursValid(true, row.quietHoursStart, row.quietHoursEnd)) {
      out.quietHours = {
        enabled: true,
        start: row.quietHoursStart.trim(),
        end: row.quietHoursEnd.trim(),
      };
    }
    const instructions = row.observerInstructions.trim();
    const focusTopics = row.observerFocusTopics.map(item => item.trim()).filter(Boolean);
    const ignoreTopics = row.observerIgnoreTopics.map(item => item.trim()).filter(Boolean);
    const triggerKeywords = row.observerTriggerKeywords.map(item => item.trim()).filter(Boolean);
    if (instructions || focusTopics.length > 0 || ignoreTopics.length > 0 || triggerKeywords.length > 0) {
      out.observerCriteria = {
        ...(instructions ? { instructions } : {}),
        ...(focusTopics.length > 0 ? { focusTopics } : {}),
        ...(ignoreTopics.length > 0 ? { ignoreTopics } : {}),
        ...(triggerKeywords.length > 0 ? { triggerKeywords } : {}),
      };
    }
    return out;
  });
}

export function ObserverTopicList(props: {
  id: string;
  value: string[];
  disabled: boolean;
  describedBy: string;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const adding = signal(false);
  const draft = signal("");
  const draftError = signal(false);
  const composing = signal(false);
  const items = () => props.value.map(entry => entry.trim()).filter(Boolean);

  const commit = (raw: string, keepOpen = false): boolean => {
    const current = items();
    const tokens = raw.split(/[,，\r\n]+/).map(token => token.trim()).filter(Boolean);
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
      if (token.length > MAX_OBSERVER_TOPIC_LENGTH || next.length >= MAX_OBSERVER_TOPICS) {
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
    draft.set(invalidTokens.join(", "));
    draftError.set(invalidTokens.length > 0);
    if (invalidTokens.length === 0 && !keepOpen) adding.set(false);
    return invalidTokens.length === 0;
  };

  const remove = (target: string) => {
    props.onChange(items().filter(item => item !== target));
  };

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Each of={items()} key={(topic) => topic}>
          {(topic) => (
            <View
              style={{
                height: 28,
                maxWidth: "100%",
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.raised,
                paddingLeft: 10,
                paddingRight: 6,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                {topic()}
              </Text>
              <Press
                disabled={props.disabled}
                onPress={() => remove(topic())}
                accessibilityLabel={t("settingAdministratorsRemove", { name: topic() })}
                style={{ width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
              >
                <Icon name="close" size={11} tint={colors.faint} />
              </Press>
            </View>
          )}
        </Each>
        <If when={adding()} else={
          <Press
            disabled={props.disabled || items().length >= MAX_OBSERVER_TOPICS}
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
              paddingHorizontal: 10,
            }}
          >
            <Icon name="plus" size={12} tint={colors.muted} />
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelChatObserverTopicAdd")}</Text>
          </Press>
        }>
          <Input
            {...inputLook({ invalid: draftError() })}
            value={draft()}
            autoFocus
            disabled={props.disabled}
            autoComplete="off"
            placeholder={t("channelChatObserverTopicPlaceholder")}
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
              if (!composing() && /[,，]$/.test(value)) {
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
      </View>
      <If when={draftError()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{t("channelChatObserverTopicInvalid")}</Text>
      </If>
    </View>
  );
}

export function ChatGroupOverrides(props: {
  kind?: ChatChannelId;
  rooms?: readonly { chatId: string; name: string }[];
  listenMode: ChatGroupListenMode;
  rows: ChatGroupDraft[];
  projects?: readonly ChatProjectOption[];
  disabled: boolean;
  onChange: (next: ChatGroupDraft[]) => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const fieldsWidth = signal(0);
  const fieldWidth = () => {
    const columns = ctx.contentWidth() >= 760 ? 4 : ctx.contentWidth() >= 540 ? 2 : 1;
    return Math.max(0, (fieldsWidth() + 10) / columns - 10);
  };
  const compact = () => ctx.contentWidth() < 540;
  const activeCriteriaKey = signal<string | null>(null);
  const openAdvanced = signal<Record<string, boolean>>({});

  const rooms = () => props.rooms ?? [];
  const projects = () => props.projects ?? [];

  const presetOptions = (): readonly { id: ChatGroupScenarioPreset; label: string }[] => [
    { id: "inherit", label: t("channelChatGroupPresetInherit") },
    { id: "quiet", label: t("channelPresetQuiet") },
    { id: "smart", label: t("channelPresetSmart") },
    { id: "active", label: t("channelPresetActive") },
    { id: "custom", label: t("channelPresetCustom") },
  ];

  const personaModeOptions = (): readonly { id: ChatPersonaMode; label: string }[] => [
    { id: "inherit", label: t("channelPersonaModeInherit") },
    { id: "append", label: t("channelPersonaModeAppend") },
    { id: "override", label: t("channelPersonaModeOverride") },
  ];

  const triOptions = (): readonly { id: TriStateChoice; label: string }[] => [
    { id: "inherit", label: t("channelChatGroupInherit") },
    { id: "on", label: t("channelChatGroupOverrideOn") },
    { id: "off", label: t("channelChatGroupOverrideOff") },
  ];

  const policyOptions = (): readonly { id: PolicyChoice; label: string }[] => [
    { id: "inherit", label: t("channelChatGroupInherit") },
    { id: "require_approval", label: t("channelChatPolicyRequireApproval") },
    { id: "auto_create", label: t("channelChatPolicyAutoCreate") },
  ];

  const memberPermissionOptions = (): readonly { id: ChatGroupMemberPermission; label: string }[] => [
    { id: "inherit", label: t("channelChatGroupInherit") },
    { id: "disabled", label: t("channelChatMemberPermissionDisabled") },
    { id: "chat_only", label: t("channelChatMemberPermissionChatOnly") },
    { id: "readonly", label: t("channelChatMemberPermissionReadonly") },
    { id: "propose", label: t("channelChatMemberPermissionPropose") },
  ];

  const addRow = (initial?: { chatId?: string; name?: string }) => {
    props.onChange([
      ...props.rows,
      {
        key: nextRowKey(),
        chatId: initial?.chatId ?? "",
        name: initial?.name ?? "",
        enabled: true,
        scenarioPreset: "inherit",
        directEnabled: "inherit",
        memberPermission: "inherit",
        passiveGroupEnabled: "inherit",
        passiveIntervalSeconds: "",
        passiveMessageCount: "",
        passiveTicketPolicy: "inherit",
        defaultProjectId: "",
        chatPersonaMode: "inherit",
        chatPersona: "",
        quietHoursEnabled: false,
        quietHoursStart: "22:00",
        quietHoursEnd: "09:00",
        observerInstructions: "",
        observerFocusTopics: [],
        observerIgnoreTopics: [],
        observerTriggerKeywords: [],
      },
    ]);
  };

  const updateRow = (key: string, patch: Partial<ChatGroupDraft>) => {
    props.onChange(props.rows.map(row => (row.key === key ? { ...row, ...patch } : row)));
  };

  const removeRow = (key: string) => {
    props.onChange(props.rows.filter(row => row.key !== key));
  };

  const idCounts = () => {
    const map = new Map<string, number>();
    for (const row of props.rows) {
      const trimmed = row.chatId.trim();
      if (trimmed) map.set(trimmed, (map.get(trimmed) ?? 0) + 1);
    }
    return map;
  };

  const availableKnownRooms = () => {
    const counts = idCounts();
    return rooms().filter(room => room.chatId.trim() && !counts.has(room.chatId.trim()));
  };

  const activeRow = () => {
    const key = activeCriteriaKey();
    return key ? props.rows.find(item => item.key === key) : undefined;
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
        <If when={availableKnownRooms().length > 0}>
          <Menu margin={8} offset={4} {...menuPopup()} trigger={
            <DropdownButton
              size="small"
              variant="secondary"
              label={t("channelChatGroupPickKnown")}
              disabled={props.disabled}
            />
          }>
            <Each of={availableKnownRooms()} key={r => r.chatId}>
              {room => (
                <MenuAction
                  label={`${room().name} · ${middleEllipsis(room().chatId, { head: 8, tail: 6 })}`}
                  onSelect={() => addRow({ chatId: room().chatId })}
                />
              )}
            </Each>
          </Menu>
        </If>
        <Button
          size="small"
          variant="secondary"
          icon="plus"
          disabled={props.disabled}
          label={t("channelChatGroupAdd")}
          onPress={() => addRow()}
        />
      </View>

      <If when={props.rows.length > 0} else={
        <View style={{ gap: 8 }}>
          <If when={props.listenMode === "allowlist"}>
            <View style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: smColor("red"),
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
                {t("channelChatGroupsEmptyAllowlistWarning")}
              </Text>
            </View>
          </If>
          <Empty
            compact
            title={t("channelChatGroupsEmpty")}
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              padding: 16,
            }}
          />
        </View>
      }>
        <View style={{ gap: 12 }}>
          <Each of={props.rows} key={r => r.key}>
            {(row, idx) => {
              const trimmedId = () => row().chatId.trim();
              const roomName = () => rooms().find(room => room.chatId === trimmedId())?.name;
              const idInvalid = () => !trimmedId() || /\s/.test(trimmedId()) || (idCounts().get(trimmedId()) ?? 0) > 1;
              const intervalInvalid = () => !isOptionalWholeNumberInRange(row().passiveIntervalSeconds, MAX_CHAT_INTERVAL_SECONDS);
              const countInvalid = () => !isOptionalWholeNumberInRange(row().passiveMessageCount, MAX_CHAT_MESSAGE_COUNT);
              const selectedProjectId = () => row().defaultProjectId.trim();
              const projectOptions = () => [
                { id: "", label: t("channelChatGroupProjectUnbound") },
                ...projects().map(project => ({ id: project.id, label: project.name })),
                ...(selectedProjectId() && !projects().some(project => project.id === selectedProjectId())
                  ? [{ id: selectedProjectId(), label: selectedProjectId() }]
                  : []),
              ];
              const hasCustomObserver = () => Boolean(
                row().observerInstructions.trim()
                || row().observerFocusTopics.some(item => item.trim().length > 0)
                || row().observerIgnoreTopics.some(item => item.trim().length > 0)
                || row().observerTriggerKeywords.some(item => item.trim().length > 0),
              );
              const hasCustomAdvanced = () => Boolean(
                row().quietHoursEnabled
                || row().directEnabled !== "inherit"
                || row().memberPermission !== "inherit"
                || row().scenarioPreset === "custom"
                || row().passiveIntervalSeconds.trim() !== ""
                || row().passiveMessageCount.trim() !== "",
              );
              const advancedOpen = () => openAdvanced()[row().key] ?? false;

              return (
                <View
                  style={{
                    gap: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.raised,
                    padding: 14,
                  }}
                >
                  <View
                    style={{
                      flexDirection: compact() ? "column" : "row",
                      flexWrap: "wrap",
                      alignItems: compact() ? "stretch" : "flex-end",
                      gap: 12,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 176, gap: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatGroupIdLabel")}</Text>
                        <If when={!!roomName() && roomName() !== trimmedId()}>
                          <View style={{ borderRadius: 4, backgroundColor: colors.surface, paddingHorizontal: 6, paddingVertical: 2 }}>
                            <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1 }}>{roomName()!}</Text>
                          </View>
                        </If>
                      </View>
                      <Input
                        {...inputLook({ invalid: idInvalid() })}
                        value={row().chatId}
                        disabled={props.disabled}
                        placeholder={t("channelChatGroupIdPlaceholder")}
                        autoComplete="off"
                        style={[inputLook({ invalid: idInvalid() }).style, { fontSize: 12, height: 32, fontFamily: "monospace" }]}
                        onChange={({ value }) => updateRow(row().key, { chatId: value })}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 144, gap: 6 }}>
                      <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatGroupNameLabel")}</Text>
                      <Input
                        {...inputLook()}
                        value={row().name}
                        disabled={props.disabled}
                        placeholder={roomName() && roomName() !== trimmedId() ? t("channelChatGroupNameResolvedPlaceholder", { name: roomName()! }) : t("channelChatGroupNamePlaceholder")}
                        autoComplete="off"
                        maxLength={120}
                        style={[inputLook().style, { fontSize: 12, height: 32 }]}
                        onChange={({ value }) => updateRow(row().key, { name: value })}
                      />
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 32 }}>
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelChatGroupEnabled")}</Text>
                      <SmSwitch
                        checked={row().enabled}
                        disabled={props.disabled}
                        label={`${t("channelChatGroupEnabled")} ${trimmedId() || idx() + 1}`}
                        onChange={enabled => updateRow(row().key, { enabled })}
                      />
                      <Button
                        size="small"
                        variant="danger"
                        disabled={props.disabled}
                        label={t("channelChatGroupRemove")}
                        onPress={() => removeRow(row().key)}
                      />
                    </View>
                  </View>

                  <View style={{
                    flexDirection: compact() ? "column" : "row",
                    gap: 10,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                    paddingTop: 12,
                  }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatGroupPresetLabel")}</Text>
                      <InlineChoiceMenu
                        label={t("channelChatGroupPresetLabel")}
                        value={row().scenarioPreset}
                        options={presetOptions()}
                        disabled={props.disabled}
                        onChange={(scenarioPreset) => {
                          if (scenarioPreset === "custom") {
                            openAdvanced.set({ ...openAdvanced(), [row().key]: true });
                          }
                          updateRow(row().key, { scenarioPreset });
                        }}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatTicketPolicy")}</Text>
                      <InlineChoiceMenu
                        label={t("channelChatTicketPolicy")}
                        value={row().passiveTicketPolicy}
                        options={policyOptions()}
                        disabled={props.disabled}
                        onChange={passiveTicketPolicy => updateRow(row().key, { passiveTicketPolicy })}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatGroupDefaultProject")}</Text>
                      <InlineChoiceMenu
                        label={t("channelChatGroupDefaultProject")}
                        value={selectedProjectId()}
                        options={projectOptions()}
                        disabled={props.disabled}
                        onChange={defaultProjectId => updateRow(row().key, { defaultProjectId })}
                      />
                    </View>
                  </View>

                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatGroupPersona")}</Text>
                      <InlineChoiceMenu
                        label={t("channelPersonaModeLabel")}
                        value={row().chatPersonaMode}
                        options={personaModeOptions()}
                        disabled={props.disabled}
                        onChange={chatPersonaMode => updateRow(row().key, { chatPersonaMode })}
                      />
                    </View>
                    <If when={row().chatPersonaMode !== "inherit"} else={
                      <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("channelPersonaInheritHint")}</Text>
                    }>
                      <Input
                        {...inputLook()}
                        value={row().chatPersona}
                        disabled={props.disabled}
                        maxLength={MAX_CHAT_PERSONA_LENGTH}
                        placeholder={t("channelChatGroupPersonaPlaceholder")}
                        style={[inputLook().style, { fontSize: 12, height: 32 }]}
                        onChange={({ value }) => updateRow(row().key, { chatPersona: value })}
                      />
                    </If>
                  </View>

                  <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
                    <Press
                      onPress={() => openAdvanced.set({ ...openAdvanced(), [row().key]: !advancedOpen() })}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingHorizontal: 4,
                        paddingVertical: 4,
                        borderRadius: 8,
                      }}
                    >
                      <Icon name={advancedOpen() ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />
                      <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                        {t("channelChatGroupAdvancedTitle")}
                      </Text>
                      <If when={hasCustomAdvanced()}>
                        <Tag tone="info">{t("channelChatGroupObserverCustomized")}</Tag>
                      </If>
                    </Press>

                    <If when={advancedOpen()}>
                      <View style={{ gap: 12, paddingHorizontal: 4, paddingBottom: 4 }}>
                        <View onLayout={({ bounds }) => fieldsWidth.set(bounds.size.width)} style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                          <View style={{ width: fieldWidth(), minWidth: 0, gap: 4 }}>
                            <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatDirectEnabled")}</Text>
                            <InlineChoiceMenu
                              label={t("channelChatDirectEnabled")}
                              value={row().directEnabled}
                              options={triOptions()}
                              disabled={props.disabled}
                              onChange={directEnabled => updateRow(row().key, { directEnabled })}
                            />
                          </View>
                          <View style={{ width: fieldWidth(), minWidth: 0, gap: 4 }}>
                            <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatGroupMemberPermission")}</Text>
                            <InlineChoiceMenu
                              label={t("channelChatGroupMemberPermission")}
                              value={row().memberPermission}
                              options={memberPermissionOptions()}
                              disabled={props.disabled}
                              onChange={memberPermission => updateRow(row().key, { memberPermission })}
                            />
                          </View>
                          <View style={{ width: fieldWidth(), minWidth: 0, gap: 4 }}>
                            <Text style={{ fontSize: 11, color: colors.muted }}>{t("channelChatPassiveEnabled")}</Text>
                            <InlineChoiceMenu
                              label={t("channelChatPassiveEnabled")}
                              value={row().passiveGroupEnabled}
                              options={triOptions()}
                              disabled={props.disabled}
                              onChange={passiveGroupEnabled => updateRow(row().key, { passiveGroupEnabled, scenarioPreset: "custom" })}
                            />
                          </View>
                          <View style={{ width: fieldWidth(), minWidth: 0, gap: 4 }}>
                            <Text style={{ fontSize: 11, color: colors.muted }}>{`${t("channelChatPassiveInterval")} (${t("settingSecondsUnit")})`}</Text>
                            <Input
                              {...inputLook({ invalid: intervalInvalid() })}
                              value={row().passiveIntervalSeconds}
                              disabled={props.disabled}
                              placeholder={t("channelChatGroupInherit")}
                              style={[inputLook({ invalid: intervalInvalid() }).style, { fontSize: 12, height: 32, fontVariant: ["tabular-nums"] }]}
                              onChange={({ value }) => updateRow(row().key, { passiveIntervalSeconds: value, scenarioPreset: "custom" })}
                            />
                          </View>
                          <View style={{ width: fieldWidth(), minWidth: 0, gap: 4 }}>
                            <Text style={{ fontSize: 11, color: colors.muted }}>{`${t("channelChatPassiveCount")} (${t("channelChatMessagesUnit")})`}</Text>
                            <Input
                              {...inputLook({ invalid: countInvalid() })}
                              value={row().passiveMessageCount}
                              disabled={props.disabled}
                              placeholder={t("channelChatGroupInherit")}
                              style={[inputLook({ invalid: countInvalid() }).style, { fontSize: 12, height: 32, fontVariant: ["tabular-nums"] }]}
                              onChange={({ value }) => updateRow(row().key, { passiveMessageCount: value, scenarioPreset: "custom" })}
                            />
                          </View>
                        </View>

                        <View style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          alignItems: "center",
                          gap: 12,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: colors.border,
                          backgroundColor: colors.surface,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                        }}>
                          <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text }}>{t("channelChatQuietHours")}</Text>
                          <SmSwitch
                            checked={row().quietHoursEnabled}
                            disabled={props.disabled}
                            label={t("channelChatQuietHours")}
                            onChange={quietHoursEnabled => updateRow(row().key, { quietHoursEnabled })}
                          />
                          <If when={row().quietHoursEnabled}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <Input
                                {...inputLook()}
                                value={row().quietHoursStart}
                                disabled={props.disabled}
                                placeholder="22:00"
                                style={[inputLook().style, { width: 80, height: 30, fontSize: 12, fontFamily: "monospace" }]}
                                onChange={({ value }) => updateRow(row().key, { quietHoursStart: value })}
                              />
                              <Text style={{ fontSize: 12, color: colors.faint }}>–</Text>
                              <Input
                                {...inputLook()}
                                value={row().quietHoursEnd}
                                disabled={props.disabled}
                                placeholder="09:00"
                                style={[inputLook().style, { width: 80, height: 30, fontSize: 12, fontFamily: "monospace" }]}
                                onChange={({ value }) => updateRow(row().key, { quietHoursEnd: value })}
                              />
                            </View>
                          </If>
                        </View>
                      </View>
                    </If>
                  </View>

                  <View style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                    paddingTop: 10,
                  }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatGroupObserverManage")}</Text>
                      <Tag tone="info">{t("settingAgentMaintainedBadge")}</Tag>
                      <If when={hasCustomObserver()} else={
                        <Text style={{ fontSize: 11, color: colors.faint }}>{t("channelChatGroupObserverInheritHint")}</Text>
                      }>
                        <Text style={{ fontSize: 11, color: colors.muted }}>
                          {t("channelChatGroupObserverSummary", {
                            keywords: row().observerTriggerKeywords.length,
                            focus: row().observerFocusTopics.length,
                            ignore: row().observerIgnoreTopics.length,
                          })}
                        </Text>
                      </If>
                    </View>
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={props.disabled}
                      label={t("channelObserverRulesManage")}
                      onPress={() => activeCriteriaKey.set(row().key)}
                    />
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <Modal
        open={Boolean(activeRow())}
        onClose={() => activeCriteriaKey.set(null)}
        title={activeRow() ? `${activeRow()!.name || activeRow()!.chatId || t("channelChatGroupNamePlaceholder")} · ${t("channelChatGroupObserverManage")}` : ""}
        description={t("channelChatGroupObserverHelp")}
        closeLabel={t("modalDone")}
        footer={
          <Button size="small" variant="primary" label={t("modalDone")} onPress={() => activeCriteriaKey.set(null)} />
        }
      >
        <If when={Boolean(activeRow())}>
          <Scroll style={{ maxHeight: windowSize().height * 0.65, flexShrink: 1 }}>
            <View style={{ gap: 14, paddingRight: 4 }}>
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatTriggerKeywords")}</Text>
                <ObserverTopicList
                  id="modal-trigger-keywords"
                  value={activeRow()!.observerTriggerKeywords}
                  disabled={props.disabled}
                  describedBy="modal-kw-label"
                  onChange={observerTriggerKeywords => updateRow(activeRow()!.key, { observerTriggerKeywords })}
                />
              </View>
              <View style={{ flexDirection: compact() ? "column" : "row", gap: 12 }}>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverFocusTopics")}</Text>
                  <ObserverTopicList
                    id="modal-focus-topics"
                    value={activeRow()!.observerFocusTopics}
                    disabled={props.disabled}
                    describedBy="modal-focus-label"
                    onChange={observerFocusTopics => updateRow(activeRow()!.key, { observerFocusTopics })}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverIgnoreTopics")}</Text>
                  <ObserverTopicList
                    id="modal-ignore-topics"
                    value={activeRow()!.observerIgnoreTopics}
                    disabled={props.disabled}
                    describedBy="modal-ignore-label"
                    onChange={observerIgnoreTopics => updateRow(activeRow()!.key, { observerIgnoreTopics })}
                  />
                </View>
              </View>
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverInstructions")}</Text>
                <Input
                  {...inputLook({
                    multiline: true,
                    invalid: activeRow()!.observerInstructions.trim().length > MAX_OBSERVER_INSTRUCTIONS_LENGTH,
                  })}
                  multiline
                  maxLength={MAX_OBSERVER_INSTRUCTIONS_LENGTH}
                  value={activeRow()!.observerInstructions}
                  disabled={props.disabled}
                  placeholder={t("channelChatGroupObserverInstructionsPlaceholder")}
                  style={[
                    inputLook({
                      multiline: true,
                      invalid: activeRow()!.observerInstructions.trim().length > MAX_OBSERVER_INSTRUCTIONS_LENGTH,
                    }).style,
                    { minHeight: 72, fontSize: 12, lineHeight: 18 },
                  ]}
                  onChange={({ value }) => updateRow(activeRow()!.key, { observerInstructions: value })}
                />
              </View>
            </View>
          </Scroll>
        </If>
      </Modal>
    </View>
  );
}
