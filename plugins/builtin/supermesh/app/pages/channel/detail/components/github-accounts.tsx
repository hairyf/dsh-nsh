// Adapted from dsh-supermesh v0.2.0-alpha.3 github-account-pool and github-monitor-card.
import { computed, effect, linkedSignal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { progressLook } from "../../../../../../../../client/components/gallery-ui";
import {
  deleteApiSupermeshChannelIdAccountAccountId,
  getApiSupermeshChannelIdDiagnostics,
  postApiSupermeshChannelIdAccountImportHost,
  putApiSupermeshChannelIdConfiguration,
} from "../../../../apis";
import type {
  GetApiSupermeshChannelResponse,
  GetApiSupermeshChannelidDiagnosticsResponse,
  PutApiSupermeshChannelidConfigurationBody,
} from "../../../../apis/index.type";
import {
  Button,
  DropdownButton,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
  Tag,
} from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import { Section } from "./section";

function RoleMenu(p: {
  title: string;
  help: string;
  value: string;
  disabled: boolean;
  choices: { id: string; label: string }[];
  select: (value: string) => void;
}) {
  return (
    <View class="gap-1">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-xs text-foreground">{p.title}</Text>
        <Menu
          {...menuPopup()}
          offset={4}
          margin={8}
          trigger={
            <DropdownButton
              disabled={p.disabled}
              size="small"
              label={p.choices.find((row) => row.id === p.value)?.label ?? "—"}
              accessibilityLabel={p.title}
            />
          }
        >
          <Each of={p.choices} key={(item) => item.id}>
            {(item) => (
              <MenuAction
                checked={p.value === item().id}
                label={item().label}
                onSelect={() => p.select(item().id)}
              />
            )}
          </Each>
        </Menu>
      </View>
      <Text class="text-xs text-muted-foreground">{p.help}</Text>
    </View>
  );
}

export function GitHubAccounts(p: {
  channel: GetApiSupermeshChannelResponse[number];
  busy: boolean;
  onBusy: (pending: boolean) => void;
  reload: () => Promise<void>;
  onIdentityChange: () => void;
}) {
  const { t } = useTranslation();
  const pool = () => p.channel.githubPool;
  const accounts = () => pool()?.accounts ?? [];
  const paths = () => ({ id: encodeURIComponent(p.channel.id) });
  const channelId = computed(() => p.channel.id);
  function perChannel<T>(initial: T) {
    return linkedSignal(() => {
      channelId();
      return initial;
    });
  }
  const pending = perChannel("");
  const diagnostics = perChannel<GetApiSupermeshChannelidDiagnosticsResponse | null>(null);
  const notice = perChannel("");
  const error = perChannel("");
  const draft = perChannel<string | null>(null);
  const seconds = () => draft() ?? String(p.channel.collectIntervalSeconds ?? 120);
  const valid = () =>
    /^\d+$/.test(seconds().trim()) && Number(seconds()) >= 60 && Number(seconds()) <= 3600;
  const rate = () => pool()?.rateLimit;
  const percent = () =>
    Math.min(100, Math.max(0, Math.round(((rate()?.remaining ?? 0) * 100) / (rate()?.limit || 1))));
  const host = () => diagnostics()?.hostDefault ?? pool()?.hostDefault;
  const hostText = () =>
    !host()
      ? "—"
      : !host()?.cliInstalled
        ? t("channelGithubHostDefaultMissing")
        : host()?.authenticated && host()?.login
          ? t("channelGithubHostDefaultReady", { login: host()!.login! })
          : t("channelGithubHostDefaultNotLoggedIn");
  const options = () =>
    accounts()
      .filter((a) => a.hasCredential)
      .map((a) => ({ id: a.id, label: a.login }));
  const tokenKinds = {
    oauth: t("channelGithubTokenKindOauth"),
    classic_pat: t("channelGithubTokenKindClassic"),
    fine_grained_pat: t("channelGithubTokenKindFineGrained"),
    unknown: "",
  };
  const sources = {
    device: t("channelGithubSourceDevice"),
    token: t("channelGithubSourceToken"),
    host_gh: t("channelGithubSourceHostGh"),
  };
  let revision = 0;
  effect(() => {
    channelId();
    return () => {
      revision++;
      p.onBusy(false);
    };
  });
  async function run(kind: string, action: () => Promise<string>, identity = false) {
    if (p.busy || pending()) return;
    const start = revision;
    p.onBusy(true);
    pending.set(kind);
    error.set("");
    notice.set("");
    try {
      const result = await action();
      if (start !== revision) return;
      if (identity) p.onIdentityChange();
      if (kind !== "diagnostics") await p.reload();
      if (start !== revision) return;
      if (kind === "poll") draft.set(null);
      notice.set(result);
    } catch (e) {
      if (start !== revision) return;
      const message = String(e);
      if (kind === "diagnostics") error.set(t("channelGithubDiagnosticsFailed"));
      else if (kind === "remove") error.set(t("channelDeleteFailed"));
      else if (kind !== "import") error.set(t("channelSaveFailed"));
      else if (message.includes("gh_missing")) error.set(t("channelAuthGhMissing"));
      else if (message.includes("host_gh_not_logged_in"))
        error.set(t("channelGithubHostNotLoggedIn"));
      else if (message.includes("channel_auth_failed")) error.set(t("channelAuthRejected"));
      else error.set(t("channelGithubImportHostFailed"));
    } finally {
      if (start === revision) {
        pending.set("");
        p.onBusy(false);
      }
    }
  }
  function configure(body: PutApiSupermeshChannelidConfigurationBody) {
    const poll = body.collectIntervalSeconds !== undefined;
    void run(
      poll ? "poll" : "role",
      async () => {
        await putApiSupermeshChannelIdConfiguration(paths(), body);
        return t(poll ? "channelGithubPollIntervalSaved" : "channelSaved");
      },
      body.botAccountId !== undefined,
    );
  }
  const time = (value: string) => new Date(value).toLocaleTimeString();
  return (
    <>
      <Section title={t("channelGithubPoolTitle")} description={t("channelGithubPoolDescription")}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="small"
            variant="secondary"
            disabled={p.busy}
            label={t(
              pending() === "import" ? "channelGithubImportingHost" : "channelGithubImportHost",
            )}
            onPress={() =>
              void run(
                "import",
                async () => {
                  const data = await postApiSupermeshChannelIdAccountImportHost(paths());
                  return t("channelGithubImportHostSuccess", { login: data.account.login });
                },
                true,
              )
            }
          />
          <Button
            size="small"
            variant="secondary"
            disabled={p.busy}
            label={t(
              pending() === "diagnostics"
                ? "channelGithubDiagnosticsRunning"
                : "channelGithubDiagnosticsRun",
            )}
            onPress={() =>
              void run("diagnostics", async () => {
                const start = revision;
                const result = await getApiSupermeshChannelIdDiagnostics(paths());
                if (start === revision) diagnostics.set(result);
                return "";
              })
            }
          />
          <Text class="text-xs text-muted-foreground">
            {t("channelGithubHostDefaultLabel") + " · " + hostText()}
          </Text>
        </View>
        <If when={!!diagnostics()}>
          <If when={!diagnostics()?.cliInstalled}>
            <Text class="text-xs text-destructive">{t("channelGithubDiagnosticsCliMissing")}</Text>
          </If>
          <If when={!diagnostics()?.proxyReachable}>
            <Text class="text-xs text-destructive">
              {t("channelGithubDiagnosticsProxyFailed", {
                error: diagnostics()?.proxyError || "network error",
              })}
            </Text>
          </If>
          <If when={!!diagnostics()?.proxyReachable && !!diagnostics()?.cliInstalled}>
            <Text class="text-xs text-muted-foreground">
              {t("channelGithubDiagnosticsOk", { version: diagnostics()?.cliVersion || "gh" })}
            </Text>
          </If>
        </If>
        <If when={!accounts().length}>
          <Text class="text-xs text-muted-foreground">{t("channelGithubPoolEmpty")}</Text>
        </If>
        <Each of={accounts()} key={(a) => a.id}>
          {(a) => (
            <View class="gap-2 rounded-lg border border-border p-3">
              <View class="flex-row flex-wrap items-center gap-1">
                <Text class="text-sm font-medium text-foreground">{a().login}</Text>
                <If when={!!sources[a().source]}>
                  <Tag>{sources[a().source]}</Tag>
                </If>
                <If when={!!tokenKinds[a().tokenKind]}>
                  <Tag>{tokenKinds[a().tokenKind]}</Tag>
                </If>
                <If when={pool()?.botAccountId === a().id}>
                  <Tag tone="success">{t("channelGithubAccountActiveBot")}</Tag>
                </If>
                <If when={pool()?.monitorAccountId === a().id}>
                  <Tag tone="info">{t("channelGithubAccountActiveMonitor")}</Tag>
                </If>
                <If when={pool()?.mergeMode === "account" && pool()?.mergeAccountId === a().id}>
                  <Tag tone="warn">{t("channelGithubAccountActiveMerge")}</Tag>
                </If>
              </View>
              <Text class="text-xs text-muted-foreground">
                {[a().commitName || a().login, a().commitEmail || a().commitEmailSuggestion]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <If when={!!a().missingScopes?.length}>
                <Text class="text-xs text-destructive">
                  {a().missingScopes.join() === "workflow"
                    ? t("channelGithubMissingWorkflowScope")
                    : t("channelGithubMissingScopes", { scopes: a().missingScopes.join(", ") })}
                </Text>
              </If>
              <View class="flex-row flex-wrap justify-end gap-2">
                <If when={pool()?.botAccountId !== a().id}>
                  <Button
                    size="small"
                    variant="secondary"
                    disabled={p.busy || !a().hasCredential}
                    label={t("channelGithubAccountSetBot")}
                    onPress={() => configure({ botAccountId: a().id })}
                  />
                </If>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={p.busy}
                  label={t("channelGithubAccountRemove")}
                  onPress={() =>
                    void run(
                      "remove",
                      async () => {
                        await deleteApiSupermeshChannelIdAccountAccountId({
                          ...paths(),
                          accountId: encodeURIComponent(a().id),
                        });
                        return t("channelSaved");
                      },
                      true,
                    )
                  }
                />
              </View>
            </View>
          )}
        </Each>
        <RoleMenu
          title={t("channelGithubRoleMonitor")}
          help={t("channelGithubRoleMonitorHelp")}
          disabled={p.busy || !accounts().length}
          choices={[{ id: "", label: t("channelGithubRoleMonitorReuseBot") }, ...options()]}
          value={pool()?.monitorAccountId ?? ""}
          select={(id) => configure({ monitorAccountId: id || null })}
        />
        <RoleMenu
          title={t("channelGithubRoleMerge")}
          help={t("channelGithubRoleMergeHelp")}
          disabled={p.busy || !accounts().length}
          choices={[
            { id: "bot", label: t("channelGithubMergeModeBot") },
            { id: "host_default", label: t("channelGithubMergeModeHostDefault") },
            ...options().map((a) => ({
              id: "acc:" + a.id,
              label: t("channelGithubMergeModeAccount", { login: a.label }),
            })),
          ]}
          value={
            pool()?.mergeMode === "account"
              ? "acc:" + pool()?.mergeAccountId
              : (pool()?.mergeMode ?? "bot")
          }
          select={(id) =>
            configure(
              id === "bot" || id === "host_default"
                ? { mergeMode: id, mergeAccountId: null }
                : { mergeMode: "account", mergeAccountId: id.slice(4) },
            )
          }
        />
      </Section>
      <Section
        title={t("channelGithubMonitorTitle")}
        description={t("channelGithubMonitorDescription")}
      >
        <Text class="text-xs text-foreground">{t("channelGithubPollInterval")}</Text>
        <View class="flex-row flex-wrap items-center gap-2">
          <Each of={[60, 120, 300, 600]}>
            {(value) => (
              <Button
                size="small"
                variant={!draft() && Number(seconds()) === value() ? "primary" : "secondary"}
                label={String(value() / 60) + "m"}
                disabled={p.busy}
                onPress={() => configure({ collectIntervalSeconds: value() })}
              />
            )}
          </Each>
        </View>
        <View class="flex-row items-center gap-2">
          <Input
            {...inputLook({ style: { flex: 1 } })}
            accessibilityLabel={t("channelGithubPollInterval")}
            keyboardType="number-pad"
            value={seconds()}
            disabled={p.busy}
            onChange={({ value }) => draft.set(value)}
          />
          <Button
            size="small"
            label={t("commonSave")}
            disabled={
              p.busy || !valid() || Number(seconds()) === (p.channel.collectIntervalSeconds ?? 120)
            }
            onPress={() => configure({ collectIntervalSeconds: Number(seconds()) })}
          />
        </View>
        <Text class="text-xs text-muted-foreground">
          {t(valid() ? "channelGithubPollIntervalHelp" : "channelGithubPollIntervalInvalid")}
        </Text>
        <Text class="text-xs text-foreground">{t("channelGithubRateLimit")}</Text>
        <If when={rate()?.limit != null && rate()?.remaining != null}>
          <Text class="text-xs text-foreground">{rate()?.remaining + " / " + rate()?.limit}</Text>
          <Progress value={percent()} {...progressLook(percent, { height: 6 })} />
        </If>
        <If when={!!rate()?.resetAt}>
          <Text class="text-xs text-muted-foreground">
            {t("channelGithubRateLimitReset", { time: time(rate()!.resetAt!) })}
          </Text>
        </If>
        <If when={!!rate()?.backoffUntil}>
          <Text class="text-xs text-muted-foreground">
            {t("channelGithubRateLimitBackoff", { time: time(rate()!.backoffUntil!) })}
          </Text>
        </If>
        <If when={!!rate()?.throttled}>
          <Text class="text-xs text-muted-foreground">
            {t("channelGithubRateLimitThrottled", {
              seconds: String(rate()?.effectiveIntervalSeconds),
            })}
          </Text>
        </If>
        <If when={rate()?.remaining == null && !rate()?.backoffUntil && !rate()?.throttled}>
          <Text class="text-xs text-muted-foreground">{t("channelGithubRateLimitEmpty")}</Text>
        </If>
      </Section>
      <If when={!!notice()}>
        <Text class="text-xs text-muted-foreground">{notice()}</Text>
      </If>
      <If when={!!error()}>
        <Text class="text-xs text-destructive">{error()}</Text>
      </If>
    </>
  );
}
