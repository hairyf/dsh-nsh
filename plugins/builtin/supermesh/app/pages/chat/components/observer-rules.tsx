import { useDshContext } from "../../../hooks/use-dsh-context";
import { reportFailure } from "../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/chat/components/observer-rules.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, useQueryClient } from "nsh-query";
import { patchApiSupermeshChatObserverCriteria } from "../../../apis";
import type { PatchApiSupermeshChatObserverCriteriaBody } from "../../../apis/index.type";
import { Button, colors, Icon, Input, inputLook, Press, smColor, Tag } from "../../../components/primitives";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import type { ChatChannelId } from "../../../types/chat";
import { type ChatRoomDetailData, formatShortTime } from "../model";

const MAX_OBSERVER_INSTRUCTIONS_LENGTH = 2_000;
const MAX_OBSERVER_TOPICS = 50;
const MAX_OBSERVER_TOPIC_LENGTH = 100;

function isChatChannelId(id: string): id is ChatChannelId {
  return /^(?:feishu|qq|wechat)(?::.+)?$/.test(id);
}

function isTopicListValid(items: readonly string[]): boolean {
  const normalized = items.map(item => item.trim()).filter(Boolean);
  return normalized.length <= MAX_OBSERVER_TOPICS
    && normalized.every(item => item.length > 0 && item.length <= MAX_OBSERVER_TOPIC_LENGTH);
}

function ObserverTopicList(props: {
  value: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const adding = signal(false);
  const draft = signal("");
  const draftError = signal(false);
  const items = () => props.value.map(entry => entry.trim()).filter(Boolean);

  const commit = (raw: string, keepOpen = false): boolean => {
    const tokens = raw.split(/[,，\r\n]+/).map(token => token.trim()).filter(Boolean);
    if (tokens.length === 0) {
      draft.set("");
      draftError.set(false);
      if (!keepOpen) adding.set(false);
      return true;
    }
    const current = items();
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
    if (next.length !== current.length)
      props.onChange(next);
    draft.set(invalidTokens.join(", "));
    draftError.set(invalidTokens.length > 0);
    if (invalidTokens.length === 0 && !keepOpen)
      adding.set(false);
    return invalidTokens.length === 0;
  };

  const remove = (target: string): void => {
    props.onChange(items().filter(item => item !== target));
  };

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Each of={items()} key={(topic) => topic}>
          {(topic) => (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                height: 28,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.raised,
                paddingLeft: 10,
                paddingRight: 6,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.text, numberOfLines: 1 }}>{topic()}</Text>
              <Press
                disabled={props.disabled}
                accessibilityLabel={t("settingAdministratorsRemove", { name: topic() })}
                onPress={() => remove(topic())}
                style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}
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
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              height: 28,
              borderRadius: 8,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
              paddingHorizontal: 10,
              opacity: props.disabled || items().length >= MAX_OBSERVER_TOPICS ? 0.5 : 1,
            }}
          >
            <Icon name="plus" size={12} tint={colors.muted} />
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelChatObserverTopicAdd")}</Text>
          </Press>
        }>
          <Input
            {...inputLook({ invalid: draftError(), style: { width: 192, height: 28, fontSize: 12 } })}
            autoFocus
            value={draft()}
            disabled={props.disabled}
            placeholder={t("channelChatObserverTopicPlaceholder")}
            onChange={({ value }) => {
              if (/[,，]$/.test(value)) {
                commit(value, true);
                return;
              }
              draft.set(value);
              draftError.set(false);
            }}
            onSubmit={() => { commit(draft(), false); }}
            onBlur={() => { commit(draft(), false); }}
          />
        </If>
      </View>
      <If when={draftError()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{t("channelChatObserverTopicInvalid")}</Text>
      </If>
    </View>
  );
}

interface CriteriaDraft {
  instructions: string;
  focusTopics: string[];
  ignoreTopics: string[];
  triggerKeywords: string[];
  reason: string;
}

function sameDraft(left: Omit<CriteriaDraft, "reason">, right: Omit<CriteriaDraft, "reason">): boolean {
  return JSON.stringify({
    instructions: left.instructions.trim(),
    focusTopics: left.focusTopics.map(item => item.trim()).filter(Boolean),
    ignoreTopics: left.ignoreTopics.map(item => item.trim()).filter(Boolean),
    triggerKeywords: left.triggerKeywords.map(item => item.trim()).filter(Boolean),
  }) === JSON.stringify({
    instructions: right.instructions.trim(),
    focusTopics: right.focusTopics.map(item => item.trim()).filter(Boolean),
    ignoreTopics: right.ignoreTopics.map(item => item.trim()).filter(Boolean),
    triggerKeywords: right.triggerKeywords.map(item => item.trim()).filter(Boolean),
  });
}

export function ObserverRules(props: { detail: ChatRoomDetailData }) {
  const ctx = useDshContext();
  const { t } = useTranslation();
  const client = useQueryClient();
  const room = () => props.detail.room;
  const channel = () => props.detail.channel;
  const rules = () => props.detail.rules;

  const groupBaseline = (): Omit<CriteriaDraft, "reason"> => ({
    instructions: rules().groupCriteria.instructions ?? "",
    focusTopics: [...(rules().groupCriteria.focusTopics ?? [])],
    ignoreTopics: [...(rules().groupCriteria.ignoreTopics ?? [])],
    triggerKeywords: [...(rules().groupCriteria.triggerKeywords ?? [])],
  });
  const channelBaseline = (): Omit<CriteriaDraft, "reason"> => ({
    instructions: rules().channelCriteria.instructions,
    focusTopics: [...rules().channelCriteria.focusTopics],
    ignoreTopics: [...rules().channelCriteria.ignoreTopics],
    triggerKeywords: [...(rules().channelCriteria.triggerKeywords ?? [])],
  });

  const groupDraft = signal<CriteriaDraft | null>(null);
  const channelOpen = signal(false);
  const channelDraft = signal<CriteriaDraft | null>(null);
  const notice = signal<string | null>(null);

  const effectiveGroup = (): CriteriaDraft => groupDraft() ?? { ...groupBaseline(), reason: "" };
  const effectiveChannel = (): CriteriaDraft => channelDraft() ?? { ...channelBaseline(), reason: "" };

  const groupDirty = () => {
    const d = groupDraft();
    return d !== null && !sameDraft(d, groupBaseline());
  };
  const channelDirty = () => {
    const d = channelDraft();
    return d !== null && !sameDraft(d, channelBaseline());
  };

  const groupValid = () => {
    const d = effectiveGroup();
    return d.instructions.trim().length <= MAX_OBSERVER_INSTRUCTIONS_LENGTH
      && isTopicListValid(d.focusTopics)
      && isTopicListValid(d.ignoreTopics)
      && isTopicListValid(d.triggerKeywords);
  };
  const channelValid = () => {
    const d = effectiveChannel();
    return d.instructions.trim().length <= MAX_OBSERVER_INSTRUCTIONS_LENGTH
      && isTopicListValid(d.focusTopics)
      && isTopicListValid(d.ignoreTopics)
      && isTopicListValid(d.triggerKeywords);
  };

  const saveMutation = createMutation(() => ({
    mutationFn: (body: PatchApiSupermeshChatObserverCriteriaBody) => patchApiSupermeshChatObserverCriteria(body),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.chat }),
      client.invalidateQueries({ queryKey: keys.channel, exact: true }),
    ]),
  }));

  const saveScope = (scope: "group" | "channel"): void => {
    const draft = scope === "group" ? effectiveGroup() : effectiveChannel();
    const valid = scope === "group" ? groupValid() : channelValid();
    if (!valid || saveMutation.isPending)
      return;
    notice.set(null);
    const body: PatchApiSupermeshChatObserverCriteriaBody = {
      ...(isChatChannelId(room().channelId) ? { channelId: room().channelId as any } : {}),
      ...(scope === "group" ? { chatId: room().chatId, scope: "group" } : { scope: "channel" }),
      instructions: draft.instructions.trim(),
      replaceFocusTopics: draft.focusTopics.map(item => item.trim()).filter(Boolean),
      replaceIgnoreTopics: draft.ignoreTopics.map(item => item.trim()).filter(Boolean),
      replaceTriggerKeywords: draft.triggerKeywords.map(item => item.trim()).filter(Boolean),
      ...(draft.reason.trim() ? { reason: draft.reason.trim() } : {}),
    };
    saveMutation.mutate(body, {
      onSuccess: () => {
        if (scope === "group") groupDraft.set(null);
        else channelDraft.set(null);
        notice.set(t("chatRulesSaved"));
      },
      onError: (error: unknown) => {
        const message = error instanceof Error ? error.message : "";
        reportFailure(t("chatRulesSaveFailed", { error: message }));
      },
    });
  };

  const renderTopicBadge = (topic: string, tagText: string, accent = false) => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: accent ? smColor("blue") : colors.border,
        backgroundColor: colors.raised,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <Text style={{ fontSize: 12, color: colors.text }}>{topic}</Text>
      <If when={!!tagText}>
        <Text style={{ fontSize: 10, color: accent ? smColor("blue") : colors.faint }}>{tagText}</Text>
      </If>
    </View>
  );

  return (
    <View style={{ minWidth: 0 }}>
      {/* Effective rules */}
      <View style={{ gap: 12, padding: 16 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
            {t("chatRulesEffectiveTitle")}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
            {t("chatRulesEffectiveDescription")}
          </Text>
        </View>

        <View style={{ flexDirection: ctx.contentWidth() >= 600 ? "row" : "column", gap: 12 }}>
          <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
            <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>{t("channelChatObserverFocusTopics")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={[...rules().inheritedFocusTopics]} key={x => `inh-f-${x}`}>
                {topic => renderTopicBadge(topic(), t("chatRulesInheritedTag"))}
              </Each>
              <Each of={[...rules().ownFocusTopics]} key={x => `own-f-${x}`}>
                {topic => renderTopicBadge(topic(), t("chatRulesGroupOwnTag"), true)}
              </Each>
              <If when={rules().inheritedFocusTopics.length === 0 && rules().ownFocusTopics.length === 0}>
                <Text style={{ fontSize: 12, color: colors.faint }}>{t("chatRulesEmptyList")}</Text>
              </If>
            </View>
          </View>

          <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
            <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>{t("channelChatObserverIgnoreTopics")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={[...rules().inheritedIgnoreTopics]} key={x => `inh-i-${x}`}>
                {topic => renderTopicBadge(topic(), t("chatRulesInheritedTag"))}
              </Each>
              <Each of={[...rules().ownIgnoreTopics]} key={x => `own-i-${x}`}>
                {topic => renderTopicBadge(topic(), t("chatRulesGroupOwnTag"))}
              </Each>
              <If when={rules().inheritedIgnoreTopics.length === 0 && rules().ownIgnoreTopics.length === 0}>
                <Text style={{ fontSize: 12, color: colors.faint }}>{t("chatRulesEmptyList")}</Text>
              </If>
            </View>
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted }}>{t("channelChatTriggerKeywords")}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={[...(rules().effectiveCriteria.triggerKeywords ?? [])]} key={x => `eff-kw-${x}`}>
              {kw => renderTopicBadge(kw(), "", true)}
            </Each>
            <If when={(rules().effectiveCriteria.triggerKeywords ?? []).length === 0}>
              <Text style={{ fontSize: 12, color: colors.faint }}>{t("chatRulesEmptyList")}</Text>
            </If>
          </View>
        </View>

        <If when={!!rules().effectiveCriteria.instructions}>
          <View
            style={{
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.raised,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
              {rules().effectiveCriteria.instructions}
            </Text>
          </View>
        </If>
      </View>

      <If when={!!notice()}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingVertical: 8 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{notice()!}</Text>
        </View>
      </If>


      {/* Group scope editor */}
      <If when={room().scope === "group"}>
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, padding: 16, gap: 12 }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("chatRulesGroupSectionTitle")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("chatRulesGroupSectionDescription")}</Text>
          </View>

          <View style={{ flexDirection: ctx.contentWidth() >= 600 ? "row" : "column", gap: 12 }}>
            <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverFocusTopics")}</Text>
              <ObserverTopicList
                value={effectiveGroup().focusTopics}
                disabled={saveMutation.isPending}
                onChange={focusTopics => groupDraft.set({ ...effectiveGroup(), focusTopics })}
              />
            </View>
            <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverIgnoreTopics")}</Text>
              <ObserverTopicList
                value={effectiveGroup().ignoreTopics}
                disabled={saveMutation.isPending}
                onChange={ignoreTopics => groupDraft.set({ ...effectiveGroup(), ignoreTopics })}
              />
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatTriggerKeywords")}</Text>
            <ObserverTopicList
              value={effectiveGroup().triggerKeywords}
              disabled={saveMutation.isPending}
              onChange={triggerKeywords => groupDraft.set({ ...effectiveGroup(), triggerKeywords })}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverInstructions")}</Text>
            <Input
              {...inputLook({ multiline: true, style: { minHeight: 60, fontSize: 12 } })}
              multiline
              value={effectiveGroup().instructions}
              disabled={saveMutation.isPending}
              placeholder={t("channelChatGroupObserverInstructionsPlaceholder")}
              onChange={({ value }) => groupDraft.set({ ...effectiveGroup(), instructions: value })}
            />
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: 10 }}>
            <View style={{ flex: 1, minWidth: 192, gap: 4 }}>
              <Text style={{ fontSize: 11, color: colors.muted }}>{t("chatRulesReasonLabel")}</Text>
              <Input
                {...inputLook({ style: { fontSize: 12 } })}
                value={effectiveGroup().reason}
                disabled={saveMutation.isPending}
                placeholder={t("chatRulesReasonPlaceholder")}
                onChange={({ value }) => groupDraft.set({ ...effectiveGroup(), reason: value })}
              />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <If when={groupDirty()}>
                <Button size="small" variant="ghost" disabled={saveMutation.isPending} label={t("settingCancel")} onPress={() => groupDraft.set(null)} />
              </If>
              <Button
                size="small"
                variant="primary"
                disabled={!groupDirty() || !groupValid() || saveMutation.isPending}
                label={saveMutation.isPending ? t("chatRulesSaving") : t("chatRulesSaveGroup")}
                onPress={() => saveScope("group")}
              />
            </View>
          </View>
        </View>
      </If>

      {/* Channel scope editor (collapsible) */}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingVertical: 14, gap: 12 }}>
        <Press
          onPress={() => channelOpen.update(v => !v)}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name={channelOpen() ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
              {t("chatRulesChannelSectionTitle", { channel: channel().name })}
            </Text>
          </View>
          <Text style={{ fontSize: 11, color: colors.faint }}>{t("chatRulesScopeChannel")}</Text>
        </Press>

        <If when={channelOpen()}>
          <View style={{ gap: 12, paddingHorizontal: 4 }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("chatRulesChannelSectionDescription")}</Text>

            <View style={{ flexDirection: ctx.contentWidth() >= 600 ? "row" : "column", gap: 12 }}>
              <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverFocusTopics")}</Text>
                <ObserverTopicList
                  value={effectiveChannel().focusTopics}
                  disabled={saveMutation.isPending}
                  onChange={focusTopics => channelDraft.set({ ...effectiveChannel(), focusTopics })}
                />
              </View>
              <View style={{ flex: ctx.contentWidth() >= 600 ? 1 : undefined, minWidth: 0, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverIgnoreTopics")}</Text>
                <ObserverTopicList
                  value={effectiveChannel().ignoreTopics}
                  disabled={saveMutation.isPending}
                  onChange={ignoreTopics => channelDraft.set({ ...effectiveChannel(), ignoreTopics })}
                />
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatTriggerKeywords")}</Text>
              <ObserverTopicList
                value={effectiveChannel().triggerKeywords}
                disabled={saveMutation.isPending}
                onChange={triggerKeywords => channelDraft.set({ ...effectiveChannel(), triggerKeywords })}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatObserverInstructions")}</Text>
              <Input
                {...inputLook({ multiline: true, style: { minHeight: 60, fontSize: 12 } })}
                multiline
                value={effectiveChannel().instructions}
                disabled={saveMutation.isPending}
                placeholder={t("channelChatObserverInstructionsPlaceholder")}
                onChange={({ value }) => channelDraft.set({ ...effectiveChannel(), instructions: value })}
              />
            </View>

            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: 10 }}>
              <View style={{ flex: 1, minWidth: 192, gap: 4 }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>{t("chatRulesReasonLabel")}</Text>
                <Input
                  {...inputLook({ style: { fontSize: 12 } })}
                  value={effectiveChannel().reason}
                  disabled={saveMutation.isPending}
                  placeholder={t("chatRulesReasonPlaceholder")}
                  onChange={({ value }) => channelDraft.set({ ...effectiveChannel(), reason: value })}
                />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <If when={channelDirty()}>
                  <Button size="small" variant="ghost" disabled={saveMutation.isPending} label={t("settingCancel")} onPress={() => channelDraft.set(null)} />
                </If>
                <Button
                  size="small"
                  variant="primary"
                  disabled={!channelDirty() || !channelValid() || saveMutation.isPending}
                  label={saveMutation.isPending ? t("chatRulesSaving") : t("chatRulesSaveChannel")}
                  onPress={() => saveScope("channel")}
                />
              </View>
            </View>
          </View>
        </If>
      </View>

      {/* Changes history */}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.line, padding: 16, gap: 10 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("chatRulesChangesTitle")}</Text>
        <If when={rules().changes.length > 0} else={
          <Text style={{ fontSize: 12, color: colors.faint }}>{t("chatRulesChangesEmpty")}</Text>
        }>
          <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: "hidden" }}>
            <Each of={rules().changes.slice(0, 15)} key={c => c.id}>
              {(change, idx) => (
                <View style={{
                  gap: 4,
                  borderTopWidth: idx() === 0 ? 0 : 1,
                  borderTopColor: colors.line,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                      <Tag tone={change().actor === "human" ? "neutral" : "info"}>
                        {t(change().actor === "orchestrator" ? "chatRulesActorOrchestrator" : change().actor === "reception" ? "chatRulesActorReception" : "chatRulesActorHuman")}
                      </Tag>
                      <Tag tone="quiet">
                        {t(change().scope === "group" ? "chatRulesScopeGroup" : "chatRulesScopeChannel")}
                      </Tag>
                    </View>
                    <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                      {formatShortTime(change().at)}
                    </Text>
                  </View>
                  <If when={!!change().reason}>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: colors.text }}>{change().reason}</Text>
                  </If>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                    <If when={!!change().after.focusTopics}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {`${t("channelChatObserverFocusTopics")}：${change().after.focusTopics!.join("、") || t("chatRulesEmptyList")}`}
                      </Text>
                    </If>
                    <If when={!!change().after.ignoreTopics}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {`${t("channelChatObserverIgnoreTopics")}：${change().after.ignoreTopics!.join("、") || t("chatRulesEmptyList")}`}
                      </Text>
                    </If>
                    <If when={!!change().after.triggerKeywords}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {`${t("channelChatTriggerKeywords")}：${change().after.triggerKeywords!.join("、") || t("chatRulesEmptyList")}`}
                      </Text>
                    </If>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
