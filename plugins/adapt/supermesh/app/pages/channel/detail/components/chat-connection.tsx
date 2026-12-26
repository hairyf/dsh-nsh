/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/chat-connection.tsx */
import { signal, Text, View } from "nsh";
import type { GetApiSupermeshChannelResponse } from "../../../../apis/index.type";
import { InlineChoiceMenu } from "../../../../components/inline-choice-menu";
import { Button, colors, Input, inputLook, Segmented, SmSwitch } from "../../../../components/primitives";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useTranslation } from "../../../../hooks/use-translation";
import type { ChatChannelId, ChatPersonaMode } from "../../../../types/chat";
import { middleEllipsis } from "../../../../utils/display";
import { MAX_CHAT_PERSONA_LENGTH } from "./chat-groups";
import type { ChatConfigFormDraft, CredentialMethod } from "./chat-model";
import { ChatQrBind } from "./chat-qr-bind";
import { channelStatus, StatusDot } from "./header";
import { Section } from "./section";

type ChannelItem = GetApiSupermeshChannelResponse[number];

export function ChatConnectionSection(props: {
  channelId: ChatChannelId;
  channel?: ChannelItem;
  busy: boolean;
  savingCredentials: boolean;
  hasCredential: boolean;
  isCustomInstance: boolean;
  supportsQr: boolean;
  supportsManual: boolean;
  effectiveAppId: string;
  appSecret: string;
  editingCredentials: boolean;
  credentialsDirty: boolean;
  credentialsValid: boolean;
  form: ChatConfigFormDraft;
  personaValid: boolean;
  onEditingCredentialsChange: (open: boolean) => void;
  onAppIdChange: (value: string) => void;
  onAppSecretChange: (value: string) => void;
  onSaveCredentials: () => void;
  onQrBound: (botName?: string) => void;
  onEditForm: (patch: Partial<ChatConfigFormDraft>) => void;
  onDeleteInstance: () => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const compact = () => ctx.contentWidth() < 540;
  const bindMethod = signal<CredentialMethod | null>(null);

  const status = () => channelStatus(props.channel);
  const botAccount = () => props.channel?.accounts.find(account => account.role === "bot")?.name;
  const effectiveMethod = (): CredentialMethod =>
    props.supportsQr && props.supportsManual
      ? (bindMethod() ?? "qr")
      : props.supportsQr
        ? "qr"
        : "manual";
  const showCredentialForm = () => !props.hasCredential || props.editingCredentials;
  const proactiveNote = () => props.channel?.proactiveNote?.trim() || null;

  const methodTabs = () => [
    { value: "qr" as const, label: t("channelChatMethodQr") },
    { value: "manual" as const, label: t("channelChatMethodManual") },
  ];

  const personaModeOptions = () => [
    { id: "inherit" as ChatPersonaMode, label: t("channelPersonaModeInherit") },
    { id: "append" as ChatPersonaMode, label: t("channelPersonaModeAppend") },
    { id: "override" as ChatPersonaMode, label: t("channelPersonaModeOverride") },
  ];

  return (
    <Section
      title={t(props.hasCredential ? "channelChatTabConnection" : "channelChatOnboardingTitle")}
      description={t(props.hasCredential ? "channelChatConnectionDescription" : "channelChatOnboardingDescription")}
    >
      <If when={props.hasCredential}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingBottom: 16,
        }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <StatusDot state={status().dot} size={status().dot === "ongoing" ? 12 : 8} />
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t(status().label)}</Text>
              <If when={!!botAccount()}>
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {`· ${t("channelChatBotIdentity", { name: botAccount()! })}`}
                </Text>
              </If>
              <If when={Boolean(props.channel?.appId)}>
                <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                  {`(${middleEllipsis(props.channel!.appId!, { head: 8, tail: 6 })})`}
                </Text>
              </If>
            </View>
            <Text style={{ fontSize: 11, lineHeight: 16, color: colors.faint }}>
              {t("channelChatEnableSwitchHelp")}
            </Text>
          </View>
          <If when={props.supportsQr || props.supportsManual}>
            <Button
              size="small"
              variant="secondary"
              disabled={props.busy}
              label={t(
                props.editingCredentials
                  ? "channelChatHideCredentials"
                  : (props.supportsQr && !props.supportsManual ? "channelChatQrRelogin" : "channelChatUpdateCredentials"),
              )}
              onPress={() => props.onEditingCredentialsChange(!props.editingCredentials)}
            />
          </If>
        </View>
      </If>

      <If when={showCredentialForm() && (props.supportsQr || props.supportsManual)}>
        <View style={{
          gap: 12,
          borderBottomWidth: props.hasCredential ? 1 : 0,
          borderBottomColor: colors.border,
          paddingBottom: props.hasCredential ? 16 : 0,
        }}>
          <If when={props.supportsQr && props.supportsManual}>
            <View style={{ alignSelf: "flex-start" }}>
              <Segmented
                size="small"
                options={methodTabs()}
                value={effectiveMethod()}
                onChange={next => bindMethod.set(next)}
              />
            </View>
          </If>

          <If when={effectiveMethod() === "qr" && props.supportsQr} else={
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: compact() ? "column" : "row", gap: 12 }}>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatAppId")}</Text>
                  <Input
                    {...inputLook()}
                    value={props.effectiveAppId}
                    disabled={!props.channel || props.busy}
                    placeholder={t("channelChatAppIdPlaceholder")}
                    autoComplete="off"
                    maxLength={512}
                    style={[inputLook().style, { fontSize: 12, height: 32, fontFamily: "monospace" }]}
                    onChange={({ value }) => props.onAppIdChange(value)}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatAppSecret")}</Text>
                  <Input
                    {...inputLook()}
                    masked
                    value={props.appSecret}
                    disabled={!props.channel || props.busy}
                    placeholder={t(props.hasCredential ? "channelChatSecretSavedPlaceholder" : "channelChatSecretPlaceholder")}
                    autoComplete="new-password"
                    maxLength={2048}
                    style={[inputLook().style, { fontSize: 12, height: 32 }]}
                    onChange={({ value }) => props.onAppSecretChange(value)}
                  />
                </View>
              </View>

              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted, flex: 1, minWidth: 160 }}>
                  {t("channelChatCredentialHelp")}
                </Text>
                <Button
                  size="small"
                  variant="primary"
                  busy={props.savingCredentials}
                  disabled={!props.channel || props.busy || !props.credentialsDirty || !props.credentialsValid}
                  label={t(props.savingCredentials ? "channelSaving" : props.hasCredential ? "channelChatSaveCredentials" : "channelChatSaveAndConnect")}
                  onPress={props.onSaveCredentials}
                />
              </View>
            </View>
          }>
            <ChatQrBind
              kind={props.channelId}
              disabled={!props.channel || props.busy}
              primary={!props.hasCredential}
              relogin={props.hasCredential}
              onBound={(botName) => {
                props.onEditingCredentialsChange(false);
                props.onQrBound(botName);
              }}
            />
          </If>
        </View>
      </If>

      <If when={props.hasCredential}>
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatDirectEnabled")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatDirectEnabledHelp")}</Text>
            </View>
            <SmSwitch
              checked={props.form.directEnabled}
              disabled={!props.channel || props.busy}
              label={t("channelChatDirectEnabled")}
              onChange={directEnabled => props.onEditForm({ directEnabled })}
            />
          </View>

          <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("channelChatPersona")}</Text>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelChatPersonaHelp")}</Text>
              </View>
              <InlineChoiceMenu
                label={t("channelPersonaModeLabel")}
                value={props.form.chatPersonaMode}
                options={personaModeOptions()}
                disabled={!props.channel || props.busy}
                onChange={chatPersonaMode => props.onEditForm({ chatPersonaMode })}
              />
            </View>
            <If when={props.form.chatPersonaMode !== "inherit"} else={
              <Text style={{ fontSize: 12, color: colors.faint }}>{t("channelPersonaInheritHint")}</Text>
            }>
              <Input
                {...inputLook({ multiline: true, invalid: !props.personaValid })}
                multiline
                maxLength={MAX_CHAT_PERSONA_LENGTH}
                disabled={!props.channel || props.busy}
                placeholder={t("channelChatPersonaPlaceholder")}
                value={props.form.chatPersona}
                style={[inputLook({ multiline: true, invalid: !props.personaValid }).style, { minHeight: 72, fontSize: 12, lineHeight: 18 }]}
                onChange={({ value }) => props.onEditForm({ chatPersona: value })}
              />
            </If>
          </View>
        </View>
      </If>

      <If when={!!proactiveNote()}>
        <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelChatProactiveNoteTitle")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{proactiveNote()!}</Text>
        </View>
      </If>

      <If when={props.isCustomInstance}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14 }}>
          <Button
            size="small"
            variant="danger"
            disabled={props.busy}
            label={t("channelDeleteInstance")}
            onPress={props.onDeleteInstance}
          />
        </View>
      </If>
    </Section>
  );
}
