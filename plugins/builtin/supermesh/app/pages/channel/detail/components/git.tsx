import { reportFailure } from "../../../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/git.tsx */
import { Clipboard, effect, openUrl, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  deleteApiSupermeshChannelIdCredential,
  deleteApiSupermeshChannelIdAuthentication,
  getApiSupermeshChannel,
  getApiSupermeshChannelIdAuthenticationAuthenticationId,
  postApiSupermeshChannelIdAuthentication,
  putApiSupermeshChannelIdConfiguration,
} from "../../../../apis";
import type { PostApiSupermeshChannelidAuthenticationResponse } from "../../../../apis/index.type";
import { Button, colors, Input, inputLook, Modal, Press, Segmented, smColor, smTint } from "../../../../components/primitives";
import { channelKindOf, CHANNELS } from "../../../../config/channels";
import { keys } from "../../../../config/query-keys";
import { useDshContext } from "../../../../hooks/use-dsh-context";
import { useTranslation } from "../../../../hooks/use-translation";
import { AdmissionNotice } from "./admission";
import { DeleteConfirmation } from "./delete-confirmation";
import { Environment } from "./environment";
import { DetailHeader } from "./header";
import { Section } from "./section";
import { GitHubAccounts } from "./github-accounts";

type GitAuthTab = "device" | "token";

function credentialRejected(error: unknown): boolean {
  return error instanceof Error && error.message.includes("channel_auth_failed");
}

function canParseUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function normalizeHost(value: string): string {
  const trimmed = value.trim();
  return canParseUrl(trimmed) ? new URL(trimmed).href : trimmed;
}

export function GitDetail(props: { channelId: string }) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const compact = () => ctx.compact() || ctx.contentWidth() < 780;
  const client = useQueryClient();

  const channels = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  }));

  const channel = () => channels.data?.find(item => item.id === props.channelId);
  const kind = () => channel()?.kind ?? channelKindOf(props.channelId);
  const displayName = () => channel()?.name ?? t(CHANNELS[kind()].label);
  const gitCaps = () => channel()?.gitCapabilities;
  const authMethods = () => channel()?.authMethods ?? [];
  const supportsCustomHost = () => Boolean(gitCaps()?.customHost);
  const allowHttp = () => Boolean(gitCaps()?.allowHttp ?? gitCaps()?.customHost);
  const supportsDeviceAuth = () => Boolean(gitCaps()?.deviceAuth || authMethods().includes("device"));
  const supportsTokenAuth = () => Boolean(gitCaps()?.tokenAuth ?? (authMethods().includes("token") || !supportsDeviceAuth()));
  const defaultHost = () => channel()?.defaultHost ?? "";

  let savingRequest = false;
  let deletingRequest = false;
  let authRequest = false;
  let authId: string | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearPoll = () => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  effect(() => {
    disposed = false;
    return () => {
      disposed = true;
      clearPoll();
    };
  });

  const confirmingDelete = signal(false);
  const poolBusy = signal(false);
  const cancelling = signal(false);
  const notice = signal("");
  const token = signal("");
  const hostDraft = signal<string | null>(null);
  const hostInvalid = signal(false);
  const commitName = signal<string | null>(null);
  const commitEmail = signal<string | null>(null);
  const confirmingEmail = signal(false);
  const methodDraft = signal<GitAuthTab | null>(null);
  const authentication = signal<PostApiSupermeshChannelidAuthenticationResponse | null>(null);
  const authenticating = signal(false);
  const authNotice = signal("");
  const copyNotice = signal("");

  const effectiveHost = () => hostDraft() ?? channel()?.host ?? defaultHost();
  const suggestion = () => channel()?.commitEmailSuggestion ?? "";
  const nameValue = () => commitName() ?? channel()?.commitName ?? "";
  const emailValue = () => commitEmail() ?? channel()?.commitEmail ?? suggestion();
  const emailMismatch = () => {
    const sug = suggestion();
    const val = emailValue().trim();
    return Boolean(sug) && Boolean(val) && val.toLowerCase() !== sug.toLowerCase();
  };
  const hasCredential = () => Boolean(channel()?.hasCredential);
  const hostDirty = () =>
    supportsCustomHost() && normalizeHost(effectiveHost()) !== normalizeHost(channel()?.host ?? defaultHost());
  const identityDirty = () =>
    nameValue().trim() !== (channel()?.commitName ?? "").trim()
    || emailValue().trim() !== (channel()?.commitEmail ?? "").trim();
  const dirty = () => hostDirty() || identityDirty() || token().length > 0;
  const canSave = () =>
    (hasCredential() || Boolean(token().trim()))
    && (hostDirty() || identityDirty() || Boolean(token().trim()));

  const activeMethod = (): GitAuthTab =>
    supportsDeviceAuth() && supportsTokenAuth()
      ? (methodDraft() ?? "device")
      : supportsDeviceAuth()
        ? "device"
        : "token";

  const encodedId = () => encodeURIComponent(props.channelId);

  const reload = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.channel, exact: true }),
      client.invalidateQueries({ queryKey: keys.node }),
    ]);
  };

  const validateHost = (): boolean => {
    if (!supportsCustomHost()) return true;
    const trimmed = effectiveHost().trim();
    const url = canParseUrl(trimmed) ? new URL(trimmed) : null;
    const protocolAllowed = Boolean(url && (url.protocol === "https:" || (allowHttp() && url.protocol === "http:")));
    const valid = Boolean(
      url && protocolAllowed && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/",
    );
    hostInvalid.set(!valid);
    return valid;
  };

  const hostInsecure = () => {
    const trimmed = effectiveHost().trim();
    return supportsCustomHost() && allowHttp() && canParseUrl(trimmed) && new URL(trimmed).protocol === "http:";
  };

  const failAuthentication = () => {
    if (disposed) return;
    clearPoll();
    authRequest = false;
    authenticating.set(false);
    authNotice.set(t("channelAuthFailed"));
  };

  const schedulePoll = () => {
    clearPoll();
    if (disposed || !authId) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (disposed || !authId) return;
      const requestId = authId;
      try {
        const next = await getApiSupermeshChannelIdAuthenticationAuthenticationId({
          id: encodedId(),
          authenticationId: authId,
        });
        if (disposed || authId !== requestId || cancelling()) return;
        if (next.status === "succeeded") await reload();
        if (disposed || authId !== requestId || cancelling()) return;
        applyAuthentication(next);
      } catch {
        if (authId === requestId && !cancelling()) failAuthentication();
      }
    }, 1000);
  };

  const applyAuthentication = (value: PostApiSupermeshChannelidAuthenticationResponse) => {
    if (disposed) return;
    if (
      !value
      || typeof value.id !== "string"
      || !value.id
      || value.channelId !== props.channelId
      || typeof value.output !== "string"
      || !["pending", "succeeded", "failed"].includes(value.status)
      || (authId && authId !== value.id)
      || (value.userCode !== undefined && typeof value.userCode !== "string")
      || (value.verificationUri !== undefined && typeof value.verificationUri !== "string")
    ) {
      throw new Error("invalid_authentication");
    }
    authId = value.id;
    authentication.set(value);
    if (value.status === "pending") {
      authNotice.set(t("channelAuthPending"));
      schedulePoll();
      return;
    }
    clearPoll();
    const notices: Record<string, string> = {
      gh_missing: t("channelAuthGhMissing"),
      glab_missing: t("channelAuthGhMissing"),
      channel_auth_network_timeout: t("channelAuthNetworkTimeout"),
      channel_auth_cancelled: t("channelAuthCancelled"),
    };
    authNotice.set(
      value.status === "succeeded"
        ? t("channelAuthSucceeded")
        : (notices[value.error ?? ""] ?? t("channelAuthFailed")),
    );
    authRequest = false;
    authenticating.set(false);
  };

  const startAuth = createMutation(() => ({
    mutationFn: () =>
      postApiSupermeshChannelIdAuthentication(
        { id: encodedId() },
        supportsCustomHost() && effectiveHost().trim() ? { host: effectiveHost().trim() } : {},
      ),
    onSettled: data => (data?.status === "pending" ? undefined : reload()),
  }));

  const authorize = async () => {
    if (!supportsDeviceAuth() || authRequest || savingRequest) return;
    if (!validateHost()) return;
    authRequest = true;
    authId = null;
    authenticating.set(true);
    authentication.set(null);
    copyNotice.set("");
    authNotice.set(t("channelAuthStarting"));
    try {
      const value = await startAuth.mutateAsync();
      applyAuthentication(value);
    } catch {
      failAuthentication();
    }
  };

  async function cancelAuth() {
    if (!authId || cancelling()) return;
    cancelling.set(true);
    clearPoll();
    try {
      await deleteApiSupermeshChannelIdAuthentication({ id: encodedId() });
      if (disposed) return;
      authId = null;
      authRequest = false;
      authentication.set(null);
      authenticating.set(false);
      authNotice.set(t("channelAuthCancelled"));
      await reload();
    } catch {
      if (!disposed && authId) {
        authNotice.set(t("channelAuthFailed"));
        schedulePoll();
      }
    } finally {
      if (!disposed) cancelling.set(false);
    }
  }

  const copyCode = async () => {
    const code = authentication()?.userCode;
    if (!code) return;
    try {
      await Clipboard.writeText(code);
      if (!disposed) copyNotice.set(t("channelAuthCopied"));
    } catch {
      if (!disposed) copyNotice.set(t("channelAuthCopyFailed"));
    }
  };

  const verificationUri = () => {
    const hostStr = effectiveHost() || defaultHost();
    const authHostOrigin = canParseUrl(hostStr) ? new URL(hostStr).origin : null;
    const rawUri = authentication()?.verificationUri;
    if (!rawUri || !canParseUrl(rawUri)) return null;
    const verification = new URL(rawUri);
    const valid = Boolean(
      authHostOrigin
      && (verification.protocol === "https:" || (allowHttp() && verification.protocol === "http:"))
      && verification.origin === authHostOrigin
      && !verification.username
      && !verification.password,
    );
    return valid ? verification.href : null;
  };

  const cancel = () => {
    clearPoll();
    hostDraft.set(null);
    hostInvalid.set(false);
    commitName.set(null);
    commitEmail.set(null);
    token.set("");
    notice.set("");
    authNotice.set("");
    copyNotice.set("");
    authentication.set(null);
    confirmingEmail.set(false);
    authId = null;
  };

  const saveMutation = createMutation(() => ({
    mutationFn: async (enabled: boolean | undefined) => {
      const payload =
        enabled !== undefined
          ? { enabled }
          : {
              ...(supportsCustomHost() ? { host: effectiveHost().trim() } : {}),
              ...(commitName() !== null ? { commitName: nameValue().trim() } : {}),
              ...(commitEmail() !== null ? { commitEmail: emailValue().trim() } : {}),
              ...(token().trim()
                ? { token: token().trim(), ...(hasCredential() ? {} : { enabled: true }) }
                : {}),
            };
      const result = await putApiSupermeshChannelIdConfiguration({ id: encodedId() }, payload);
      if (!("channel" in result)) throw new Error("channel_save_failed");
    },
    onSettled: reload,
  }));

  const commit = async (toggle: boolean) => {
    const ch = channel();
    if (!ch || savingRequest || authRequest) return;
    savingRequest = true;
    notice.set("");
    try {
      await saveMutation.mutateAsync(toggle ? !ch.enabled : undefined);
      if (disposed) return;
      if (!toggle) cancel();
      notice.set(t("channelSaved"));
    } catch (error) {
      if (!disposed)
        reportFailure(
          t(
            credentialRejected(error)
              ? kind() === "gitlab"
                ? "channelGitlabAuthRejected"
                : "channelAuthRejected"
              : "channelSaveFailed",
          ),
        );
    } finally {
      savingRequest = false;
    }
  };

  const save = async (toggle = false) => {
    if (!channel() || savingRequest || authRequest || (toggle ? !hasCredential() : !canSave())) return;
    if (!toggle && !validateHost()) return;
    if (!toggle && commitEmail() !== null && emailMismatch()) {
      confirmingEmail.set(true);
      return;
    }
    await commit(toggle);
  };

  const openDelete = () => {
    if (!hasCredential() || savingRequest || authRequest) return;
    savingRequest = true;
    confirmingDelete.set(true);
  };

  const closeDelete = () => {
    if (deletingRequest) return;
    savingRequest = false;
    confirmingDelete.set(false);
  };

  const deleteMutation = createMutation(() => ({
    mutationFn: async () => {
      const result = await deleteApiSupermeshChannelIdCredential({ id: encodedId() });
      if (!("channel" in result)) throw new Error("channel_delete_failed");
    },
    onSettled: reload,
  }));

  const deleteCredentials = async () => {
    if (!confirmingDelete() || deletingRequest || !hasCredential()) return;
    deletingRequest = true;
    notice.set("");
    try {
      await deleteMutation.mutateAsync();
      if (disposed) return;
      cancel();
    } catch {
      if (!disposed) reportFailure(t("channelDeleteFailed"));
    } finally {
      deletingRequest = false;
      savingRequest = false;
      if (!disposed) confirmingDelete.set(false);
    }
  };

  const busy = () => saveMutation.isPending || authenticating() || confirmingDelete() || poolBusy();
  const authTabs = () => [
    { value: "device" as GitAuthTab, label: t("channelAuthorize") },
    { value: "token" as GitAuthTab, label: t("channelToken") },
  ];

  return (
    <View style={{ gap: 20, minWidth: 0 }}>
      <DetailHeader
        kind={kind()}
        channel={channel()}
        busy={busy()}
        onDelete={openDelete}
        onToggle={() => void save(true)}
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
          {t(supportsCustomHost() ? "channelGitAvailabilityCustomHost" : "channelGitAvailabilityDevice")}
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

      <AdmissionNotice channel={channel()} />
      <If when={kind() !== "github"}>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelSingleAccount")}</Text>
      </If>

      <View style={{ flexDirection: compact() ? "column" : "row", alignItems: "flex-start", gap: 16, minWidth: 0 }}>
        <View style={{ flex: compact() ? undefined : 1.6, minWidth: 0, width: compact() ? "100%" : undefined, gap: 16 }}>
          <If when={kind() === "github" && !!channel()?.githubPool}>
            <GitHubAccounts
              channel={channel()!}
              busy={busy()}
              onBusy={poolBusy.set}
              reload={reload}
              onIdentityChange={() => {
                commitName.set(null);
                commitEmail.set(null);
              }}
            />
          </If>
          <If when={supportsCustomHost()}>
            <Section title={t("channelSite")} description={t("channelSiteDescription")}>
              <View style={{ gap: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelHost")}</Text>
                <Input
                  {...inputLook({ invalid: hostInvalid() })}
                  value={effectiveHost()}
                  disabled={busy()}
                  autoComplete="url"
                  style={[inputLook({ invalid: hostInvalid() }).style, { fontSize: 12, height: 34 }]}
                  onChange={({ value }) => {
                    hostDraft.set(value);
                    hostInvalid.set(false);
                  }}
                  onBlur={validateHost}
                />
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelHostHelp")}</Text>
                <If when={hostInsecure()}>
                  <View style={{
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: smColor("red"),
                    backgroundColor: smTint("red", 0.05),
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                  }}>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>{t("channelHostInsecure")}</Text>
                  </View>
                </If>
                <If when={hostInvalid()}>
                  <Text style={{ fontSize: 12, color: smColor("red") }}>{t("channelHostInvalid")}</Text>
                </If>
              </View>
            </Section>
          </If>

          <Section title={t("channelAccount")} description={t("channelAccountDescription")}>
            <View style={{ flexDirection: ctx.contentWidth() < 540 ? "column" : "row", gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelCommitName")}</Text>
                <Input
                  {...inputLook()}
                  placeholder="Supermesh Bot"
                  value={nameValue()}
                  disabled={busy()}
                  maxLength={200}
                  autoComplete="off"
                  style={[inputLook().style, { fontSize: 12, height: 34 }]}
                  onChange={({ value }) => commitName.set(value)}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelCommitEmail")}</Text>
                <Input
                  {...inputLook()}
                  placeholder={suggestion() || "bot@example.com"}
                  value={emailValue()}
                  disabled={busy()}
                  maxLength={254}
                  autoComplete="off"
                  style={[inputLook().style, { fontSize: 12, height: 34 }]}
                  onChange={({ value }) => commitEmail.set(value)}
                />
              </View>
            </View>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelCommitHelp")}</Text>

            <If when={supportsDeviceAuth() || supportsTokenAuth()}>
              <View style={{ gap: 12, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
                <If when={supportsDeviceAuth() && supportsTokenAuth()}>
                  <View style={{ alignSelf: "flex-start" }}>
                    <Segmented
                      size="small"
                      options={authTabs()}
                      value={activeMethod()}
                      onChange={next => methodDraft.set(next)}
                    />
                  </View>
                </If>

                <If when={activeMethod() === "device" && supportsDeviceAuth()} else={
                  <View style={{ gap: 10 }}>
                    <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelTokenLabel")}</Text>
                    <Input
                      {...inputLook()}
                      masked
                      value={token()}
                      disabled={busy()}
                      autoComplete="new-password"
                      placeholder={t("channelTokenPlaceholder")}
                      style={[inputLook().style, { fontSize: 12, height: 34 }]}
                      onChange={({ value }) => token.set(value)}
                    />
                    <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                      {t("channelGitTokenDescription")}
                    </Text>
                  </View>
                }>
                  <View style={{ gap: 12, alignItems: "flex-start" }}>
                    <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                      {kind() === "github"
                        ? t("channelGithubAuthorizeDescription")
                        : t("channelGitAuthorizeDescription", { name: displayName() })}
                    </Text>
                    <If when={kind() === "github" && Boolean(channel()?.missingScopes?.includes("workflow"))}>
                      <View style={{
                        width: "100%",
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: smTint("amber", 0.35),
                        backgroundColor: smTint("amber", 0.1),
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                      }}>
                        <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("amber") }}>
                          {t("channelGithubMissingWorkflowScope")}
                        </Text>
                      </View>
                    </If>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Button
                        size="small"
                        variant="primary"
                        busy={authenticating()}
                        disabled={busy()}
                        label={t("channelAuthorizeAction", { name: displayName() })}
                        onPress={() => void authorize()}
                      />
                      <If when={authenticating() && authentication()?.status === "pending"}>
                        <Button
                          size="small"
                          variant="secondary"
                          busy={cancelling()}
                          label={t("channelAuthCancel")}
                          onPress={() => void cancelAuth()}
                        />
                      </If>
                      <If when={!!authNotice()}>
                        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{authNotice()}</Text>
                      </If>
                    </View>
                    <If when={Boolean(authentication()?.userCode)}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelAuthCode")}</Text>
                        <View style={{
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor: colors.border,
                          backgroundColor: colors.well,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                        }}>
                          <Text style={{ fontSize: 12, fontFamily: "monospace", color: colors.text, userSelect: "text" }}>
                            {authentication()!.userCode!}
                          </Text>
                        </View>
                        <Button size="small" variant="secondary" label={t("channelAuthCopyCode")} onPress={() => void copyCode()} />
                        <If when={!!copyNotice()}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{copyNotice()}</Text>
                        </If>
                      </View>
                    </If>
                    <If when={!!verificationUri()}>
                      <Press onPress={() => void openUrl(verificationUri()!)}>
                        <Text style={{ fontSize: 12, color: smColor("blue"), textDecorationLine: "underline" }}>
                          {t("channelAuthOpenVerification")}
                        </Text>
                      </Press>
                    </If>
                    <If when={Boolean(authentication()?.output)}>
                      <View style={{
                        width: "100%",
                        borderRadius: 8,
                        backgroundColor: colors.well,
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                      }}>
                        <Text style={{ fontSize: 12, lineHeight: 18, fontFamily: "monospace", color: colors.text, userSelect: "text" }}>
                          {authentication()!.output}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>
              </View>
            </If>

            <If when={!!notice()}>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{notice()}</Text>
            </If>

            <If when={dirty()}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
                <Button size="small" variant="secondary" disabled={busy()} label={t("channelCancel")} onPress={cancel} />
                <Button
                  size="small"
                  variant="primary"
                  busy={saveMutation.isPending}
                  disabled={busy() || !canSave()}
                  label={t(saveMutation.isPending ? "channelSaving" : "channelSaveConfiguration")}
                  onPress={() => void save()}
                />
              </View>
            </If>
          </Section>
        </View>

        <View style={{ width: compact() ? "100%" : undefined, flex: compact() ? undefined : 1, minWidth: 0 }}>
          <Environment channel={channel()} description={t("channelGitWorkerIdentity", { name: displayName() })} />
        </View>
      </View>

      <Modal
        open={confirmingEmail()}
        onClose={() => confirmingEmail.set(false)}
        title={t("channelCommitEmailMismatchTitle")}
        closeLabel={t("channelCancel")}
        description={t("channelCommitEmailMismatchDescription", {
          email: emailValue().trim(),
          suggestion: suggestion(),
        })}
        footer={
          <>
            <Button variant="secondary" disabled={saveMutation.isPending} label={t("channelCancel")} onPress={() => confirmingEmail.set(false)} />
            <Button
              variant="primary"
              disabled={saveMutation.isPending}
              label={t("channelCommitEmailMismatchConfirm")}
              onPress={() => {
                confirmingEmail.set(false);
                void commit(false);
              }}
            />
          </>
        }
      />

      <DeleteConfirmation
        open={confirmingDelete()}
        deleting={deleteMutation.isPending}
        onClose={closeDelete}
        onConfirm={() => void deleteCredentials()}
      />
    </View>
  );
}
