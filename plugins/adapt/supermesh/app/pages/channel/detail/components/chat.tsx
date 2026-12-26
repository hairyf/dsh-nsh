/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshChannelId,
  deleteApiSupermeshChannelIdCredential,
  getApiSupermeshChannel,
  getApiSupermeshChatMember,
  getApiSupermeshProject,
  putApiSupermeshChannelIdConfiguration,
} from "../../../../apis";
import type { GetApiSupermeshChannelResponse, PutApiSupermeshChannelidConfigurationBody } from "../../../../apis/index.type";
import { Button, colors, Segmented, smColor, smTint } from "../../../../components/primitives";
import { StickySaveBar } from "../../../../components/sticky-save-bar";
import { channelKindOf } from "../../../../config/channels";
import { keys } from "../../../../config/query-keys";
import { refreshChatChannels } from "../../../../config/refresh";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useActions } from "../../../../hooks/use-store";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatChannelId, ChatObserverConfig, ChatObserverCriteria } from "../../../../types/chat";
import { middleEllipsis } from "../../../../utils/display";
import { ChatAccessTab } from "./chat-access-tab";
import { ChatAdvancedTab } from "./chat-advanced-tab";
import { ChatConnectionSection } from "./chat-connection";
import { fromGroupDrafts } from "./chat-groups";
import { ChatGroupsTab } from "./chat-groups-tab";
import {
  CHAT_SCENARIO_PRESET_SPECS,
  type ChatConfigFormDraft,
  type ChatDetailTab,
  isCredentialAuthError,
  type ScenarioPresetId,
  serializeDraftSignature,
  toFormDraft,
  validateChatForm,
} from "./chat-model";
import { fromBindingDrafts } from "./chat-user-bindings";
import { DeleteConfirmation } from "./delete-confirmation";
import { Environment } from "./environment";
import { DetailHeader } from "./header";

type ChannelItem = GetApiSupermeshChannelResponse[number];

export function ChatDetail(props: { kind: ChatChannelId }) {
  const channels = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
    refetchInterval: 8_000,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  }));

  const channel = () => channels.data?.find(item => item.id === props.kind);
  const loadError = () =>
    channels.error instanceof Error
      ? channels.error
      : channels.error
        ? new Error(String(channels.error))
        : null;

  return (
    <ChatDetailForm
      kind={props.kind}
      channel={channel()}
      loading={channels.isLoading}
      loadError={loadError()}
    />
  );
}

function ChatDetailForm(props: {
  kind: ChatChannelId;
  channel?: ChannelItem;
  loading: boolean;
  loadError: Error | null;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const compact = () => ctx.compact();
  const { go } = useActions();
  const client = useQueryClient();

  const encodedId = () => encodeURIComponent(props.kind);
  const isCustomInstance = () => props.kind.includes(":");
  const hasCredential = () => Boolean(props.channel?.hasCredential);

  const capabilities = () => props.channel?.capabilities ?? [];
  const authMethods = () => props.channel?.authMethods ?? [];
  const hasGroup = () => capabilities().includes("group") && !capabilities().includes("private_only");
  const supportsQr = () => authMethods().includes("qr") || capabilities().includes("qr_bind");
  const supportsManual = () => authMethods().includes("app_secret") || (!supportsQr() && authMethods().length === 0);

  const projects = createQuery(() => ({
    queryKey: keys.project,
    queryFn: () => getApiSupermeshProject(),
    enabled: hasCredential() && hasGroup(),
  }));
  const membersQuery = createQuery(() => ({
    queryKey: keys.chatMembers(props.kind),
    queryFn: () => getApiSupermeshChatMember({ channel: props.kind }),
    enabled: hasCredential(),
    refetchInterval: 8_000,
  }));

  const knownMembers = () => membersQuery.data?.members ?? [];
  const projectOptions = () =>
    (projects.data ?? [])
      .filter(project => project.available !== false)
      .map(project => ({ id: project.id, name: project.name }));

  const baseline = () => toFormDraft(props.channel?.chatConfig);

  const activeTab = signal<ChatDetailTab>("connection");
  const editingCredentials = signal(false);
  const appIdDraft = signal<string | null>(null);
  const appSecret = signal("");
  const formDraft = signal<ChatConfigFormDraft | null>(null);
  const confirmingDelete = signal(false);
  const notice = signal<string | null>(null);
  const errorMessage = signal<string | null>(null);
  const bindingError = signal<string | null>(null);

  const refreshChannel = () => refreshChatChannels(client);

  const saveMutation = createMutation(() => ({
    mutationFn: (body: PutApiSupermeshChannelidConfigurationBody) =>
      putApiSupermeshChannelIdConfiguration({ id: encodedId() }, body),
    onSettled: refreshChannel,
  }));

  const clearMutation = createMutation(() => ({
    mutationFn: () => deleteApiSupermeshChannelIdCredential({ id: encodedId() }),
    onSettled: refreshChannel,
  }));

  const deleteInstanceMutation = createMutation(() => ({
    mutationFn: () => deleteApiSupermeshChannelId({ id: encodedId() }),
    onSettled: refreshChannel,
  }));

  const effectiveAppId = () => appIdDraft() ?? props.channel?.appId ?? "";
  const effectiveForm = () => formDraft() ?? baseline();
  const appIdChanged = () => appIdDraft() !== null && appIdDraft()!.trim() !== (props.channel?.appId ?? "").trim();
  const secretEntered = () => appSecret().trim().length > 0;
  const credentialsDirty = () => appIdChanged() || secretEntered();
  const credentialsValid = () => !credentialsDirty() || (Boolean(effectiveAppId().trim()) && (hasCredential() || secretEntered()));

  const validation = () => validateChatForm(effectiveForm());
  const effectiveBindings = () => fromBindingDrafts(effectiveForm().bindings);
  const configDirty = () => formDraft() !== null && serializeDraftSignature(formDraft()!) !== serializeDraftSignature(baseline());
  const dirty = () => credentialsDirty() || configDirty();
  const formValid = () => {
    const v = validation();
    return credentialsValid()
      && v.intervalValid
      && v.countValid
      && v.debounceValid
      && v.quietHoursValid
      && v.personaValid
      && v.observerValid
      && v.bindingsValid
      && v.groupsValid;
  };
  const busy = () => saveMutation.isPending || clearMutation.isPending || deleteInstanceMutation.isPending;

  const applyPreset = (preset: ScenarioPresetId) => {
    const spec = CHAT_SCENARIO_PRESET_SPECS[preset];
    const current = formDraft() ?? baseline();
    formDraft.set({
      ...current,
      scenarioPreset: preset,
      directEnabled: spec.directEnabled,
      passiveGroupEnabled: spec.passiveGroupEnabled,
      passiveIntervalSeconds: spec.passiveIntervalSeconds,
      passiveMessageCount: spec.passiveMessageCount,
      passiveTicketPolicy: spec.passiveTicketPolicy,
      inboundDebounceSeconds: preset === "active" ? 1.5 : 1.8,
      observer: {
        ...current.observer,
        ...spec.observer,
        criteria: current.observer.criteria,
      },
    });
    notice.set(null);
    errorMessage.set(null);
  };

  const editForm = (patch: Partial<ChatConfigFormDraft>) => {
    formDraft.set({ ...(formDraft() ?? baseline()), ...patch });
    notice.set(null);
    errorMessage.set(null);
  };

  const editObserver = (patch: Partial<Omit<ChatObserverConfig, "criteria">>) => {
    const current = formDraft() ?? baseline();
    formDraft.set({
      ...current,
      scenarioPreset: "custom",
      observer: {
        ...current.observer,
        ...patch,
      },
    });
    notice.set(null);
    errorMessage.set(null);
  };

  const editObserverCriteria = (patch: Partial<ChatObserverCriteria>) => {
    const current = formDraft() ?? baseline();
    formDraft.set({
      ...current,
      observer: {
        ...current.observer,
        criteria: {
          ...current.observer.criteria,
          ...patch,
        },
      },
    });
    notice.set(null);
    errorMessage.set(null);
  };

  const discardDraft = () => {
    appIdDraft.set(null);
    appSecret.set("");
    formDraft.set(null);
    notice.set(null);
    errorMessage.set(null);
  };

  const handleToggleEnabled = (nextEnabled: boolean) => {
    if (!hasCredential() || busy()) return;
    notice.set(null);
    errorMessage.set(null);
    bindingError.set(null);
    saveMutation.mutate(
      { enabled: nextEnabled },
      {
        onError: (error: unknown) => {
          bindingError.set(error instanceof Error ? error.message : t("channelSaveFailed"));
        },
      },
    );
  };

  const handleSave = (scope: "credentials" | "all") => {
    if (!props.channel || busy()) return;
    notice.set(null);
    errorMessage.set(null);

    const body: PutApiSupermeshChannelidConfigurationBody = {};
    if (credentialsDirty()) {
      if (!credentialsValid()) {
        errorMessage.set(t("channelChatCredentialBothRequired"));
        return;
      }
      body.appId = effectiveAppId().trim();
      if (secretEntered()) body.appSecret = appSecret().trim();
      if (!hasCredential()) body.enabled = true;
    }

    if (scope === "all" && configDirty()) {
      const v = validation();
      const form = effectiveForm();
      if (!v.intervalValid || !v.countValid) {
        errorMessage.set(t("channelChatThresholdInvalid"));
        return;
      }
      if (!v.personaValid) {
        errorMessage.set(t("channelChatPersonaInvalid"));
        return;
      }
      if (!v.observerValid) {
        errorMessage.set(t("channelChatObserverInvalid"));
        return;
      }
      if (!v.bindingsValid) {
        errorMessage.set(t("channelChatBindingInvalid"));
        return;
      }
      if (!v.groupsValid) {
        errorMessage.set(t("channelChatGroupInvalid"));
        return;
      }
      const trimmedPersona = form.chatPersonaMode === "inherit" ? "" : form.chatPersona.trim();
      body.chatConfig = {
        scenarioPreset: form.scenarioPreset,
        directEnabled: form.directEnabled,
        publicGroupChatEnabled: form.memberPermission !== "disabled",
        memberPermission: form.memberPermission,
        chatPersonaMode: form.chatPersonaMode,
        chatPersona: trimmedPersona,
        inboundDebounceSeconds: form.inboundDebounceSeconds,
        quietHours: form.quietHoursEnabled
          ? {
              enabled: true,
              start: form.quietHoursStart.trim(),
              end: form.quietHoursEnd.trim(),
            }
          : {
              enabled: false,
              start: form.quietHoursStart.trim() || "22:00",
              end: form.quietHoursEnd.trim() || "09:00",
            },
        groupListenMode: form.groupListenMode,
        groups: fromGroupDrafts(form.groups),
        access: {
          allowUsers: form.allowUsers.map(item => item.trim()).filter(Boolean),
          denyUsers: form.denyUsers.map(item => item.trim()).filter(Boolean),
          bindings: fromBindingDrafts(form.bindings),
        },
        passiveGroupEnabled: form.passiveGroupEnabled,
        passiveIntervalSeconds: form.passiveIntervalSeconds,
        passiveMessageCount: form.passiveMessageCount,
        passiveTicketPolicy: form.passiveTicketPolicy,
        observer: {
          enabled: form.observer.enabled,
          quietSeconds: form.observer.quietSeconds,
          forceMessageCount: form.observer.forceMessageCount,
          forceWaitSeconds: form.observer.forceWaitSeconds,
          cooldownSeconds: form.observer.cooldownSeconds,
          hourlyBudget: form.observer.hourlyBudget,
          keywordCoalesceSeconds: form.observer.keywordCoalesceSeconds ?? 3,
          keywordBypassCooldown: form.observer.keywordBypassCooldown ?? true,
          criteria: {
            instructions: form.observer.criteria.instructions.trim(),
            focusTopics: form.observer.criteria.focusTopics.map(item => item.trim()).filter(Boolean),
            ignoreTopics: form.observer.criteria.ignoreTopics.map(item => item.trim()).filter(Boolean),
            triggerKeywords: (form.observer.criteria.triggerKeywords ?? []).map(item => item.trim()).filter(Boolean),
          },
        },
      };
    }

    if (Object.keys(body).length === 0) return;

    saveMutation.mutate(body, {
      onSuccess: () => {
        appIdDraft.set(null);
        appSecret.set("");
        editingCredentials.set(false);
        if (scope === "all") formDraft.set(null);
        notice.set(t("channelSaved"));
      },
      onError: (error: unknown) => {
        errorMessage.set(isCredentialAuthError(error) ? t("channelChatAuthRejected") : t("channelSaveFailed"));
      },
    });
  };

  const handleClearCredentials = () => {
    if (!hasCredential() || busy()) return;
    notice.set(null);
    errorMessage.set(null);
    bindingError.set(null);
    clearMutation.mutate(undefined, {
      onSuccess: () => {
        confirmingDelete.set(false);
        editingCredentials.set(false);
        discardDraft();
      },
      onError: () => {
        confirmingDelete.set(false);
        bindingError.set(t("channelDeleteFailed"));
      },
    });
  };

  const handleAdminBound = ({ boundSenderId, account }: { boundSenderId?: string; account?: string }) => {
    const senderId = boundSenderId?.trim();
    if (!senderId) return;
    const prev = formDraft();
    if (!prev) return;
    const senderKey = senderId.toLowerCase();
    const allowUsers = [...prev.allowUsers];
    let bindings = prev.bindings.map(item => ({ ...item, userIds: [...item.userIds] }));
    const accountName = account?.trim();
    if (accountName) {
      const accountKey = accountName.toLowerCase();
      bindings = bindings.map(item => ({
        ...item,
        userIds: item.account.trim().toLowerCase() === accountKey
          ? item.userIds
          : item.userIds.filter(entry => entry.trim().toLowerCase() !== senderKey),
      }));
      const matched = bindings.find(item => item.account.trim().toLowerCase() === accountKey);
      if (matched) {
        if (!matched.userIds.some(entry => entry.trim().toLowerCase() === senderKey)) {
          matched.userIds.push(senderId);
        }
      } else {
        bindings.push({ key: `bound-${Date.now()}-${senderId}`, account: accountName, userIds: [senderId] });
      }
      if (!allowUsers.some(entry => entry.trim().toLowerCase() === accountKey)) {
        allowUsers.push(accountName);
      }
    } else if (!allowUsers.some(entry => entry.trim().toLowerCase() === senderKey)) {
      allowUsers.push(senderId);
    }
    formDraft.set({ ...prev, allowUsers, bindings });
  };

  const lastDrop = () => props.channel?.lastDrop ?? null;
  const lastDropText = () => {
    const drop = lastDrop();
    if (!drop) return null;
    const actor = drop.senderId && drop.senderId !== drop.actor
      ? `${drop.actor} (${middleEllipsis(drop.senderId, { head: 8, tail: 6 })})`
      : drop.actor;
    const time = new Date(drop.at).toLocaleString();
    if (drop.reason === "user_denied") return t("channelChatLastDropDenied", { actor, time });
    if (drop.reason === "user_not_allowed") return t("channelChatLastDropNotAllowed", { actor, time });
    if (drop.reason === "not_administrator") return t("channelLastDropNotAdministrator", { actor, time });
    return t("channelChatLastDropGeneric", { actor, reason: drop.reason, time });
  };
  const lastDropBoundAccount = () => {
    const drop = lastDrop();
    if (!drop?.senderId) return undefined;
    return effectiveBindings().find(binding =>
      binding.userIds.some(userId => userId.toLowerCase() === drop.senderId!.toLowerCase()),
    )?.account;
  };
  const canQuickAllowLastDrop = () => {
    const drop = lastDrop();
    if (!hasCredential() || drop?.reason !== "user_not_allowed" || !drop.senderId) return false;
    const allow = effectiveForm().allowUsers;
    if (allow.some(item => item.trim().toLowerCase() === drop.senderId!.toLowerCase())) return false;
    const bound = lastDropBoundAccount();
    return !bound || !allow.some(item => item.trim().toLowerCase() === bound.toLowerCase());
  };

  const detailTabs = () => [
    { value: "connection" as ChatDetailTab, label: t("channelChatTabConnection") },
    ...(hasGroup() ? [{ value: "groups" as ChatDetailTab, label: t("channelChatTabGroups") }] : []),
    { value: "access" as ChatDetailTab, label: t("channelChatTabAccess") },
    { value: "advanced" as ChatDetailTab, label: t("channelChatTabAdvanced") },
  ];
  const currentTab = (): ChatDetailTab =>
    detailTabs().some(tab => tab.value === activeTab()) ? activeTab() : "connection";

  const validationError = () => {
    if (errorMessage() || !dirty() || formValid()) return null;
    const v = validation();
    if (!credentialsValid()) return t("channelChatCredentialBothRequired");
    if (!v.intervalValid || !v.countValid) return t("channelChatThresholdInvalid");
    if (!v.personaValid) return t("channelChatPersonaInvalid");
    if (!v.observerValid) return t("channelChatObserverInvalid");
    if (!v.bindingsValid) return t("channelChatBindingInvalid");
    return t("channelChatGroupInvalid");
  };

  const envDescription = () =>
    t(
      props.channel?.kind === "wechat"
        ? "channelWechatEnvironment"
        : props.channel?.kind === "qq"
          ? "channelQqEnvironment"
          : props.channel?.kind === "feishu"
            ? "channelFeishuEnvironment"
            : "channelChatEnvironmentGeneric",
    );

  return (
    <View style={{ gap: 20, minWidth: 0 }}>
      <DetailHeader
        kind={props.channel?.kind ?? channelKindOf(props.kind)}
        channel={props.channel}
        busy={busy()}
        onDelete={() => confirmingDelete.set(true)}
        onToggle={handleToggleEnabled}
      />

      <View style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.well,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>
          {t("channelChatAvailabilityGeneric")}
        </Text>
      </View>

      <If when={props.loading}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("channelLoading")}</Text>
      </If>
      <If when={!!props.loadError}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
          {t("channelLoadFailed", { error: props.loadError!.message })}
        </Text>
      </If>
      <If when={Boolean(props.channel?.connectionError)}>
        <View style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: smColor("red"),
          backgroundColor: smTint("red", 0.05),
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {t("channelChatConnectionErrorDetail", { error: props.channel!.connectionError! })}
          </Text>
        </View>
      </If>
      <If when={!!lastDropText()}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: smColor("red"),
          backgroundColor: smTint("red", 0.05),
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {lastDropText()!}
          </Text>
          <If when={canQuickAllowLastDrop()}>
            <Button
              size="small"
              variant="secondary"
              disabled={busy()}
              label={t("channelChatLastDropAddAllow")}
              onPress={() => editForm({
                allowUsers: [...effectiveForm().allowUsers, lastDropBoundAccount() ?? lastDrop()!.senderId!],
              })}
            />
          </If>
        </View>
      </If>
      <If when={!hasCredential() && !!notice()}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{notice()!}</Text>
      </If>
      <If when={Boolean(bindingError() || (!hasCredential() && errorMessage()))}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
          {(bindingError() ?? errorMessage())!}
        </Text>
      </If>

      {/* Exact 2-column layout: Left main tabs + card + save bar, Right 280px Environment sidebar */}
      <View style={{ flexDirection: compact() ? "column" : "row", alignItems: "flex-start", gap: 16, minWidth: 0 }}>
        <View style={{ flex: 1, minWidth: 0, width: compact() ? "100%" : undefined, gap: 16 }}>
          <If when={hasCredential()}>
            <View style={{ alignSelf: "flex-start", maxWidth: "100%" }}>
              <Segmented
                size="small"
                options={detailTabs()}
                value={currentTab()}
                onChange={next => activeTab.set(next)}
              />
            </View>
          </If>

          <If when={!hasCredential() || currentTab() === "connection"}>
            <ChatConnectionSection
              channelId={props.kind}
              channel={props.channel}
              busy={busy()}
              savingCredentials={saveMutation.isPending && credentialsDirty() && !configDirty()}
              hasCredential={hasCredential()}
              isCustomInstance={isCustomInstance()}
              supportsQr={supportsQr()}
              supportsManual={supportsManual()}
              effectiveAppId={effectiveAppId()}
              appSecret={appSecret()}
              editingCredentials={editingCredentials()}
              credentialsDirty={credentialsDirty()}
              credentialsValid={credentialsValid()}
              form={effectiveForm()}
              personaValid={validation().personaValid}
              onEditingCredentialsChange={open => editingCredentials.set(open)}
              onAppIdChange={(value) => {
                appIdDraft.set(value);
                notice.set(null);
                errorMessage.set(null);
              }}
              onAppSecretChange={(value) => {
                appSecret.set(value);
                notice.set(null);
                errorMessage.set(null);
              }}
              onSaveCredentials={() => handleSave("credentials")}
              onQrBound={(botName) => {
                appIdDraft.set(null);
                appSecret.set("");
                errorMessage.set(null);
                notice.set(botName ? t("channelChatQrSucceeded", { name: botName }) : t("channelChatQrSucceededGeneric"));
              }}
              onEditForm={editForm}
              onDeleteInstance={() => {
                bindingError.set(null);
                deleteInstanceMutation.mutate(undefined, {
                  onSuccess: () => go("channel"),
                  onError: (error: unknown) => bindingError.set((error instanceof Error ? error.message : "") || t("commonError")),
                });
              }}
            />
          </If>

          <If when={hasCredential() && hasGroup() && currentTab() === "groups"}>
            <ChatGroupsTab
              channelId={props.kind}
              disabled={!props.channel || busy()}
              form={effectiveForm()}
              instructionsValid={validation().instructionsValid}
              rooms={props.channel?.knownRooms}
              projects={projectOptions()}
              onApplyPreset={applyPreset}
              onEditForm={editForm}
              onEditObserverCriteria={editObserverCriteria}
            />
          </If>

          <If when={hasCredential() && currentTab() === "access"}>
            <ChatAccessTab
              channelId={props.kind}
              disabled={!props.channel || busy()}
              hasGroup={hasGroup()}
              form={effectiveForm()}
              knownMembers={knownMembers()}
              effectiveBindings={effectiveBindings()}
              onEditForm={editForm}
              onAdminBound={handleAdminBound}
            />
          </If>

          <If when={hasCredential() && currentTab() === "advanced"}>
            <ChatAdvancedTab
              disabled={!props.channel || busy()}
              hasGroup={hasGroup()}
              form={effectiveForm()}
              validation={validation()}
              onEditForm={editForm}
              onEditObserver={editObserver}
            />
          </If>

          <If when={hasCredential()}>
            <StickySaveBar
              dirty={dirty()}
              valid={Boolean(props.channel) && formValid()}
              pending={busy()}
              saveLabel={t("channelSaveConfiguration")}
              notice={notice()}
              error={errorMessage() ?? validationError()}
              onDiscard={discardDraft}
              onSave={() => handleSave("all")}
            />
          </If>
        </View>

        <View style={{ width: compact() ? "100%" : 280, flexShrink: 0, minWidth: 0 }}>
          <Environment channel={props.channel} description={envDescription()} />
        </View>
      </View>

      <DeleteConfirmation
        open={confirmingDelete()}
        deleting={clearMutation.isPending}
        onClose={() => confirmingDelete.set(false)}
        onConfirm={handleClearCredentials}
      />
    </View>
  );
}
