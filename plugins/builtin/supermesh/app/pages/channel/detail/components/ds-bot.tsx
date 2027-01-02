import { reportFailure } from "../../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/ds-bot.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshChannelDsBotRoleBotId,
  getApiSupermeshChannel,
  getApiSupermeshChatMember,
  getApiSupermeshProject,
  putApiSupermeshChannelIdConfiguration,
} from "../../../../apis";
import type { GetApiSupermeshChannelResponse, PutApiSupermeshChannelidConfigurationBody } from "../../../../apis/index.type";
import { InlineChoiceMenu } from "../../../../components/inline-choice-menu";
import {
  Button,
  colors,
  Icon,
  Input,
  inputLook,
  Press,
  smColor,
  smTint,
  SmSwitch,
  Tag,
} from "../../../../components/primitives";
import { StickySaveBar } from "../../../../components/sticky-save-bar";
import { keys } from "../../../../config/query-keys";
import { refreshChatChannels } from "../../../../config/refresh";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useActions } from "../../../../hooks/use-store";
import { useTranslation } from "../../../../hooks/use-translation";
import { AdmissionNotice } from "./admission";
import { MAX_CHAT_PERSONA_LENGTH } from "./chat-groups";
import { type ChatMemberOption, ChatUserList } from "./chat-user-list";
import { DeleteConfirmation } from "./delete-confirmation";
import { channelStatus, DetailHeader, StatusDot } from "./header";
import { MeshBotCreate } from "./mesh-bot-create";
import { Section } from "./section";

type Channel = GetApiSupermeshChannelResponse[number];
type RoomProjectStatus = NonNullable<Channel["meshRooms"]>[number]["projectStatus"];

interface RoomDraft {
  chatId: string;
  name: string;
  enabled: boolean;
  defaultProjectId: string;
  joined: boolean;
  projectStatus: RoomProjectStatus;
  directories: string[];
}

interface DsBotDraft {
  directEnabled: boolean;
  publicGroupChatEnabled: boolean;
  chatPersona: string;
  allowUsers: string[];
  denyUsers: string[];
  rooms: RoomDraft[];
}

function roomDrafts(channel: Channel | undefined): RoomDraft[] {
  const config = channel?.chatConfig;
  const saved = new Map((config?.groups ?? []).map(group => [group.chatId, group]));
  const rooms: RoomDraft[] = (channel?.meshRooms ?? []).map(room => ({
    chatId: room.chatId,
    name: room.name,
    enabled: saved.get(room.chatId)?.enabled !== false,
    defaultProjectId: saved.get(room.chatId)?.defaultProjectId ?? "",
    joined: true,
    projectStatus: room.projectStatus,
    directories: [...room.directories],
  }));
  const listed = new Set(rooms.map(room => room.chatId));
  for (const group of config?.groups ?? []) {
    if (listed.has(group.chatId)) continue;
    rooms.push({
      chatId: group.chatId,
      name: group.name ?? group.chatId,
      enabled: group.enabled !== false,
      defaultProjectId: group.defaultProjectId ?? "",
      joined: false,
      projectStatus: "unmatched",
      directories: [],
    });
  }
  return rooms;
}

function draftOf(channel: Channel | undefined): DsBotDraft {
  const config = channel?.chatConfig;
  return {
    directEnabled: config?.directEnabled ?? true,
    publicGroupChatEnabled: config?.publicGroupChatEnabled ?? true,
    chatPersona: config?.chatPersona ?? "",
    allowUsers: (config?.access?.allowUsers ?? []).filter(userId => userId.includes(":bot:")),
    denyUsers: [...(config?.access?.denyUsers ?? [])],
    rooms: roomDrafts(channel),
  };
}

function signature(draft: DsBotDraft): string {
  return JSON.stringify({
    directEnabled: draft.directEnabled,
    publicGroupChatEnabled: draft.publicGroupChatEnabled,
    chatPersona: draft.chatPersona.trim(),
    allowUsers: draft.allowUsers.map(item => item.trim()).filter(Boolean),
    denyUsers: draft.denyUsers.map(item => item.trim()).filter(Boolean),
    rooms: draft.rooms.map(room => ({
      chatId: room.chatId.trim(),
      name: room.name.trim(),
      enabled: room.enabled,
      defaultProjectId: room.defaultProjectId.trim(),
    })),
  });
}

const statusTone: Record<RoomProjectStatus, "success" | "info" | "danger" | "quiet"> = {
  matched: "success",
  ambiguous: "info",
  disabled: "info",
  unregistered: "danger",
  unmatched: "quiet",
  none: "quiet",
};

export function DsBotDetail(props: { channelId?: string }) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const roomWidth = signal(0);
  const compact = () => ctx.compact() || ctx.contentWidth() < 780;
  const client = useQueryClient();
  const { go, setSettingSection } = useActions();
  const channelId = () => props.channelId ?? "ds-bot";
  const encodedId = () => encodeURIComponent(channelId());

  const channels = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
    refetchInterval: 8_000,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  }));
  const channel = () => channels.data?.find(item => item.id === channelId());

  const saved = signal<DsBotDraft | null>(null);
  const notice = signal<string | null>(null);
  const confirmingDelete = signal(false);
  const advancedOpen = signal(false);

  const projects = createQuery(() => ({
    queryKey: keys.project,
    queryFn: () => getApiSupermeshProject(),
    enabled: Boolean(channel()?.hasCredential),
  }));
  const members = createQuery(() => ({
    queryKey: keys.chatMembers(channelId(), channel()?.appId),
    queryFn: () => getApiSupermeshChatMember({ channel: channelId() }),
    enabled: Boolean(channel()?.hasCredential),
    refetchInterval: 8_000,
  }));

  const refresh = () => refreshChatChannels(client);
  const save = createMutation(() => ({
    mutationFn: (body: PutApiSupermeshChannelidConfigurationBody) =>
      putApiSupermeshChannelIdConfiguration({ id: encodedId() }, body),
    onSettled: refresh,
  }));
  const remove = createMutation(() => ({
    mutationFn: (botId: string) => deleteApiSupermeshChannelDsBotRoleBotId({ botId }),
    onSettled: refresh,
  }));

  const baseline = () => draftOf(channel());
  const draft = () => saved() ?? baseline();
  const dirty = () => saved() !== null && signature(saved()!) !== signature(baseline());
  const busy = () => save.isPending || remove.isPending;
  const botAccount = () => channel()?.accounts.find(account => account.role === "bot")?.name;
  const status = () => channelStatus(channel());
  const knownMembers = (): ChatMemberOption[] => members.data?.members ?? [];
  const botMembers = () => knownMembers().filter(member => member.senderId.includes(":bot:"));
  const projectOptions = () =>
    (projects.data ?? [])
      .filter(project => project.available !== false)
      .map(project => ({ id: project.id, label: project.name }));
  const personaValid = () => draft().chatPersona.trim().length <= MAX_CHAT_PERSONA_LENGTH;
  const roomsValid = () => new Set(draft().rooms.map(room => room.chatId)).size === draft().rooms.length;
  const formValid = () => personaValid() && roomsValid();
  const hasCredential = () => Boolean(channel()?.hasCredential);

  const edit = (patch: Partial<DsBotDraft>) => {
    saved.set({ ...(saved() ?? baseline()), ...patch });
    notice.set(null);
  };

  const editRoom = (chatId: string, patch: Partial<RoomDraft>) => {
    const base = saved() ?? baseline();
    saved.set({
      ...base,
      rooms: base.rooms.map(room => (room.chatId === chatId ? { ...room, ...patch } : room)),
    });
    notice.set(null);
  };

  const saveDraft = () => {
    if (!dirty() || !formValid() || busy()) return;
    notice.set(null);
    const cur = draft();
    save.mutate(
      {
        chatConfig: {
          directEnabled: cur.directEnabled,
          publicGroupChatEnabled: cur.publicGroupChatEnabled,
          chatPersona: cur.chatPersona.trim(),
          groupListenMode: "all",
          groups: cur.rooms.map(room => ({
            chatId: room.chatId,
            ...(room.name.trim() && room.name.trim() !== room.chatId ? { name: room.name.trim() } : {}),
            ...(room.enabled ? {} : { enabled: false }),
            ...(room.defaultProjectId.trim() ? { defaultProjectId: room.defaultProjectId.trim() } : {}),
          })),
          access: {
            allowUsers: cur.allowUsers.map(item => item.trim()).filter(Boolean),
            denyUsers: cur.denyUsers.map(item => item.trim()).filter(Boolean),
          },
        },
      },
      {
        onSuccess: () => {
          saved.set(null);
          notice.set(t("channelSaved"));
        },
        onError: () => reportFailure(t("channelDsBotSaveFailed")),
      },
    );
  };

  const toggleEnabled = (enabled: boolean) => {
    if (!hasCredential() || busy()) return;
    notice.set(null);
    save.mutate(
      { enabled },
      {
        onError: () => reportFailure(t("channelDsBotSaveFailed")),
      },
    );
  };

  const createBot = (meshBotName: string) => {
    save.mutate(
      { createMeshBot: true, meshBotName, enabled: true },
      {
        onError: () => reportFailure(t("channelDsBotCreateFailed")),
      },
    );
  };

  const deleteBot = () => {
    const providerId = channel()?.providerId;
    if (!providerId) return;
    remove.mutate(providerId, {
      onSuccess: () => confirmingDelete.set(false),
      onError: (error: unknown) => {
        confirmingDelete.set(false);
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("mesh_bot_main")) reportFailure(t("channelDsBotDeleteMain"));
        else if (msg.includes("mesh_bot_changed")) reportFailure(t("channelDsBotDeleteChanged"));
        else reportFailure(t("channelDsBotDeleteFailed"));
      },
    });
  };

  const joinedCount = () => draft().rooms.filter(room => room.joined).length;
  const saveErrorObj = () =>
    save.error instanceof Error ? save.error : save.error ? new Error(String(save.error)) : null;

  return (
    <View style={{ gap: 20, minWidth: 0 }}>
      <DetailHeader
        kind="ds-bot"
        channel={channel()}
        busy={busy()}
        onDelete={() => confirmingDelete.set(true)}
        onToggle={toggleEnabled}
      />

      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.raised,
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}
      >
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>
          {t("channelDsBotAvailability")}
        </Text>
      </View>

      <If when={channels.isLoading}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("channelLoading")}</Text>
      </If>
      <If when={!!channels.error}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
          {t("channelLoadFailed", {
            error: channels.error instanceof Error ? channels.error.message : String(channels.error),
          })}
        </Text>
      </If>
      <If when={Boolean(channel()?.connectionError)}>
        <View style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: smColor("red"),
          backgroundColor: smTint("red", 0.05),
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}>
          <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
            {t("channelChatConnectionErrorDetail", { error: channel()!.connectionError! })}
          </Text>
        </View>
      </If>

      <AdmissionNotice channel={channel()} />

      <View style={{ flexDirection: compact() ? "column" : "row", alignItems: "flex-start", gap: 16, minWidth: 0 }}>
        <View style={{ flex: compact() ? undefined : 1.6, minWidth: 0, width: compact() ? "100%" : undefined, gap: 16 }}>
          <Section title={t("channelDsBotTitle")} description={t("channelDsBotStatusHelp")}>
            <If when={hasCredential()}>
              <View style={{ gap: 4, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 14 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <StatusDot state={status().dot} size={status().dot === "ongoing" ? 12 : 8} />
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t(status().label)}</Text>
                  <If when={!!botAccount()}>
                    <Text style={{ fontSize: 12, color: colors.muted }}>
                      {`· ${t("channelChatBotIdentity", { name: botAccount()! })}`}
                    </Text>
                  </If>
                </View>
                <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>{t("channelDsBotEnableHelp")}</Text>
              </View>
            </If>

            <If when={!hasCredential() && Boolean(channel()) && !channels.error}>
              <MeshBotCreate
                available={channel()!.dsBotAvailable === true}
                recreate={channel()!.configured}
                busy={busy()}
                error={saveErrorObj()}
                onClearError={() => save.reset()}
                onCreate={createBot}
              />
            </If>
            <If when={hasCredential()}>
              <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("channelDsBotConnectedHelp")}</Text>
            </If>
          </Section>

          <If when={hasCredential()}>
            <View style={{ gap: 16 }}>
              <Section title={t("channelDsBotCollaborationTitle")} description={t("channelDsBotCollaborationHelp")}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelDsBotBotCollab")}</Text>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelDsBotBotCollabHelp")}</Text>
                  </View>
                  <SmSwitch
                    checked={draft().publicGroupChatEnabled}
                    disabled={busy()}
                    label={t("channelDsBotBotCollab")}
                    onChange={publicGroupChatEnabled => edit({ publicGroupChatEnabled })}
                  />
                </View>

                <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
                  <View style={{ gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelDsBotAllowBots")}</Text>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelDsBotAllowBotsHelp")}</Text>
                  </View>
                  <ChatUserList
                    id="allow-bots"
                    value={draft().allowUsers}
                    disabled={busy()}
                    describedBy="allow-bots-help"
                    members={botMembers()}
                    pickMode="member_id"
                    placeholder={t("channelDsBotAllowBotsPlaceholder")}
                    onChange={allowUsers => edit({ allowUsers })}
                  />
                </View>

                <View style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                  paddingTop: 16,
                }}>
                  <Text style={{ flex: 1, minWidth: 220, fontSize: 12, lineHeight: 18, color: colors.muted }}>
                    {t("channelDsBotDispatchNote")}
                  </Text>
                  <Button
                    size="small"
                    variant="secondary"
                    label={t("channelDsBotManageAdmins")}
                    onPress={() => {
                      setSettingSection("general");
                      go("setting");
                    }}
                  />
                </View>
              </Section>

              <Section
                title={t("channelDsBotRoomsTitle")}
                description={joinedCount() ? `${t("channelDsBotRoomCount", { count: joinedCount() })} · ${t("channelDsBotRoomsHelp")}` : t("channelDsBotRoomsHelp")}
              >
                <If when={!joinedCount()}>
                  <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("channelDsBotNoJoinedRooms")}</Text>
                </If>
                <If when={draft().rooms.length > 0}>
                  <View onLayout={({ bounds }) => roomWidth.set(bounds.size.width)} style={{ minWidth: 0 }}>
                    <Each of={draft().rooms} key={r => r.chatId}>
                      {(room, idx) => {
                        const selected = () => room().defaultProjectId.trim();
                        const options = () => [
                          { id: "", label: t("channelDsBotProjectAuto") },
                          ...projectOptions(),
                          ...(selected() && !projectOptions().some(option => option.id === selected())
                            ? [{ id: selected(), label: t("channelDsBotProjectUnavailable") }]
                            : []),
                        ];
                        const projectStatusLabel = () => ({
                          matched: t("channelDsBotProjectMatched"),
                          ambiguous: t("channelDsBotProjectAmbiguous"),
                          disabled: t("channelDsBotProjectDisabled"),
                          unregistered: t("channelDsBotProjectUnregistered"),
                          unmatched: t("channelDsBotProjectUnmatched"),
                          none: t("channelDsBotProjectNoDirectory"),
                        }[room().projectStatus]);
                        const directory = () => room().directories[0];
                        const rowDisabled = () => busy() || !room().joined;
                        const statusText = () =>
                          !room().joined
                            ? t("channelDsBotGroupUnavailable")
                            : !room().enabled
                              ? t("channelDsBotGroupDisabled")
                              : room().projectStatus === "none" && !directory()
                                ? null
                                : projectStatusLabel();
                        return (
                          <View style={{
                            borderTopWidth: idx() === 0 ? 0 : 1,
                            borderTopColor: colors.border,
                            paddingVertical: 12,
                            flexDirection: roomWidth() < 480 ? "column" : "row",
                            alignItems: roomWidth() < 480 ? "stretch" : "center",
                            gap: 12,
                          }}>
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                                <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                                  {room().name}
                                </Text>
                                <If when={!!statusText()}>
                                  <Tag tone={room().joined && room().enabled ? statusTone[room().projectStatus] : "quiet"}>
                                    {statusText()!}
                                  </Tag>
                                </If>
                              </View>
                              <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                                {directory() ?? t("channelDsBotProjectNoDirectory")}
                              </Text>
                            </View>
                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                              <InlineChoiceMenu
                                label={`${room().name} · ${t("channelDsBotRoomProject")}`}
                                value={selected()}
                                placeholder={t("channelDsBotProjectAuto")}
                                options={options()}
                                disabled={rowDisabled()}
                                style={{ minWidth: 140 }}
                                onChange={defaultProjectId => editRoom(room().chatId, { defaultProjectId })}
                              />
                              <SmSwitch
                                checked={room().enabled}
                                disabled={rowDisabled()}
                                label={`${room().name} · ${t("channelChatGroupEnabled")}`}
                                onChange={enabled => editRoom(room().chatId, { enabled })}
                              />
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </Section>

              <View style={{
                gap: 12,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                padding: 20,
              }}>
                <Press
                  onPress={() => advancedOpen.set(!advancedOpen())}
                  style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                >
                  <Text style={{ fontSize: 14, fontWeight: "500", color: colors.text }}>{t("channelDsBotAdvanced")}</Text>
                  <View class="flex-row items-center gap-1">
                    <Text style={{ fontSize: 12, color: colors.faint }}>
                      {t(advancedOpen() ? "channelChatHide" : "channelChatShow")}
                    </Text>
                    <Icon
                      name={advancedOpen() ? "chevron-up" : "chevron-down"}
                      size={12}
                      tint={colors.faint}
                    />
                  </View>
                </Press>
                <If when={advancedOpen()}>
                  <View style={{ gap: 16, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatDirectEnabled")}</Text>
                        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelDsBotDirectHelp")}</Text>
                      </View>
                      <SmSwitch
                        checked={draft().directEnabled}
                        disabled={busy()}
                        label={t("channelChatDirectEnabled")}
                        onChange={directEnabled => edit({ directEnabled })}
                      />
                    </View>

                    <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
                      <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatPersona")}</Text>
                      <Input
                        {...inputLook({ multiline: true, invalid: !personaValid() })}
                        multiline
                        maxLength={MAX_CHAT_PERSONA_LENGTH}
                        disabled={busy()}
                        placeholder={t("channelChatPersonaPlaceholder")}
                        value={draft().chatPersona}
                        style={[inputLook({ multiline: true, invalid: !personaValid() }).style, { minHeight: 72, fontSize: 12, lineHeight: 18 }]}
                        onChange={({ value }) => edit({ chatPersona: value })}
                      />
                      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatPersonaHelp")}</Text>
                    </View>

                    <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
                      <View style={{ gap: 2 }}>
                        <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatDenyUsers")}</Text>
                        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatDenyUsersHelp")}</Text>
                      </View>
                      <ChatUserList
                        id="ds-bot-deny-users"
                        value={draft().denyUsers}
                        disabled={busy()}
                        describedBy="ds-bot-deny-help"
                        members={knownMembers()}
                        pickMode="member_id"
                        onChange={denyUsers => edit({ denyUsers })}
                      />
                    </View>
                  </View>
                </If>
              </View>

              <StickySaveBar
                dirty={dirty()}
                valid={formValid()}
                pending={busy()}
                saveLabel={t("channelSaveConfiguration")}
                notice={notice()}
                error={!personaValid() ? t("channelChatPersonaInvalid") : null}
                onDiscard={() => {
                  saved.set(null);
                  notice.set(null);
                }}
                onSave={saveDraft}
              />
            </View>
          </If>
        </View>

        <View style={{ width: compact() ? "100%" : undefined, flex: compact() ? undefined : 1, minWidth: 0 }}>
          <Section title={t("channelDsBotIdentity")} description={t("channelDsBotIdentityHelp")}>
            <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("channelDsBotAccessHelp")}</Text>
          </Section>
        </View>
      </View>

      <DeleteConfirmation
        open={confirmingDelete()}
        deleting={remove.isPending}
        botName={botAccount() || channel()?.providerId}
        onClose={() => confirmingDelete.set(false)}
        onConfirm={deleteBot}
      />
    </View>
  );
}
