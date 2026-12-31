import { cleanup, type InputRef, platform, signal, Text, View } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { Badge, Button, buttonLabel, buttonLook, colors, Icon, inputLook, RoundButton } from "../../components/gallery-ui/index";
import { ProviderIcon } from "../features/providers/brand";
import { Tool } from "../features/sessions/controls";
import { remoteAdvice, remoteIssue } from "../utils/remote-issue";
import type { RemoteAccountHost } from "../../shared/contracts/remote-account";
import { ConnectionField } from "./devices/connection-field";
import { Caption, DeviceDialog, Heading, pane } from "./devices/parts";
import { Actions } from "./layout";
import { defaultServer, remoteAccount, type RemoteAccountProps } from "./remote-account-state";

type Account = ReturnType<typeof remoteAccount>;
const field = platform.desktop ? {} : { height: 44 };
const size = platform.desktop ? undefined : "large" as const;

export function RemoteAccountCard(props: RemoteAccountProps) {
  const account = remoteAccount(props);
  const { t, state, expanded, signedIn, busy, locked, failed, status, message } = account;
  return (
    <View
      testID={props.inlineLogin ? undefined : "devices-remote-account-card"}
      style={
        props.inlineLogin
          ? { gap: 12 }
          : {
              ...pane(),
              paddingHorizontal: platform.desktop ? 22 : 18,
              paddingVertical: 16,
              gap: 10,
            }
      }
    >
      <If when={!props.inlineLogin}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: signedIn() ? "flex-start" : "center",
            gap: 9,
          }}
        >
          <Icon name="person" tint={colors.muted} size={17} />
          <View style={{ flex: 1, minWidth: 100, gap: 6 }}>
            <Heading text="DSH Remote" />
            <If when={!!state() && !signedIn()}>
              <Actions>
                <View testID="devices-remote-server-badge">
                  <Badge label={account.server().replace(/^https?:\/\//, "")} />
                </View>
                <View testID="devices-remote-optional-badge">
                  <Badge label={t("可选", "Optional")} />
                </View>
              </Actions>
            </If>
            <If when={signedIn()}>
              <View testID="devices-remote-status" style={{ alignSelf: "flex-start" }}>
                <Badge label={t("已登录", "Signed in")} />
              </View>
            </If>
          </View>
          <If when={signedIn()}>
            <SignOut account={account} />
          </If>
          <If when={!signedIn() && busy() !== "oauth"}>
            <View testID="devices-remote-expand">
              <Button
                testID={platform.desktop ? undefined : "mobile-remote-toggle"}
                size={platform.desktop ? "small" : undefined}
                variant={platform.desktop ? "ghost" : "secondary"}
                label={expanded() ? t("收起", "Collapse") : t("登录", "Sign in")}
                disabled={locked()}
                onPress={account.toggle}
              />
            </View>
          </If>
        </View>
        <If when={!signedIn() && !expanded()}>
          <Caption
            text={t(
              "用同一账号查看其他电脑，支持自建服务器。",
              "See computers on your account or use a self-hosted server.",
            )}
          />
        </If>
      </If>
      <If when={!state() && !failed()}>
        <Caption text={t("正在读取账号…", "Checking account…")} />
      </If>
      <If when={signedIn()}>
        <Directory account={account} inline={props.inlineLogin} />
      </If>
      <If when={!!state() && !signedIn() && expanded()}>
        <View testID={props.inlineLogin ? "mobile-remote-form" : undefined} style={{ gap: 12 }}>
          <If
            when={!!props.inlineLogin && account.server() !== defaultServer && !account.editing()}
          >
            <Caption text={account.server()} />
          </If>
          <If when={busy() === "logout"} else={<SignIn account={account} />}>
            <Caption text={t("正在退出…", "Signing out…")} />
          </If>
        </View>
      </If>
      <If when={!signedIn() && (failed() || (!expanded() && !!message()))}>
        <ErrorText text={message()} />
      </If>
      <If when={failed()}>
        <Button
          testID="devices-remote-retry"
          variant="ghost"
          label={t("重试", "Retry")}
          onPress={status}
        />
      </If>
    </View>
  );
}

function ErrorText(p: { text: string }) {
  return <Text testID="devices-remote-error" style={{ fontSize: 12, lineHeight: 17, color: colors.danger }}>{p.text}</Text>;
}

function SignIn(p: { account: Account }) {
  const a = p.account;
  const { t, state, busy, editing, draft, locked, needsCode, code, canSubmit, submit, cancel, message } = a;
  const error = () => a.failed() ? "" : message();
  return <View style={{ gap: 12 }}>
    <If when={editing()}>
      <ConnectionField label={t("服务器地址", "Server URL")} error={error()}>
        <Input {...inputLook({ style: field })} testID="devices-remote-server-input" accessibilityLabel={t("服务器地址", "Server URL")}
          keyboardType="url" autoCapitalize="none" autoCorrect={false} value={draft()} placeholder={defaultServer}
          onChange={({ value }) => draft.set(value)} onSubmit={a.applyServer} />
      </ConnectionField>
      <Button testID="devices-remote-server-apply" size={size} disabled={locked()} label={t("应用", "Apply")} onPress={a.applyServer} />
      <Button testID="mobile-remote-edit-server" variant="ghost" label={t("取消", "Cancel")} onPress={a.editServer} />
    </If>
      <If when={busy() === "oauth"}>
        <View testID="devices-remote-oauth-waiting" style={{ gap: 12 }}>
          <Caption
            text={
              state()?.waitingForBrowser
                ? t("等待浏览器授权…", "Waiting for browser approval…")
                : t("正在授权…", "Authorizing…")
            }
          />
          <If when={!!error()}>
            <ErrorText text={error()} />
          </If>
          <Button
            testID="devices-remote-oauth-reopen"
            icon="external"
            label={t("重新打开浏览器", "Reopen browser")}
            size={size}
            busy={a.opening()}
            disabled={!state()?.waitingForBrowser}
            onPress={a.openBrowser}
          />
          <Button
            testID="devices-remote-oauth-copy"
            variant="secondary"
            icon="copy"
            size={size}
            label={a.copyResult() || t("复制登录链接", "Copy sign-in link")}
            disabled={!state()?.waitingForBrowser || a.opening()}
            onPress={a.copyLoginLink}
          />
          <Button
            testID="devices-remote-oauth-cancel"
            variant="ghost"
            label={t("取消", "Cancel")}
            onPress={cancel}
          />
        </View>
      </If>
    <If when={needsCode()}>
      <ConnectionField label={t("双重验证码", "Two-factor code")} error={error()}>
        <Input {...inputLook({ style: field })} testID="devices-remote-2fa-input" accessibilityLabel={t("双重验证码", "Two-factor code")}
          value={code()} masked autoComplete="one-time-code" autoCapitalize="none" autoCorrect={false} disabled={locked()}
          onChange={({ value }) => code.set(value)} onSubmit={submit} />
      </ConnectionField>
      <Button testID="devices-remote-2fa-submit" size={size} label={t("验证", "Verify")} busy={busy() === "verify"} disabled={!canSubmit()} onPress={submit} />
      <Button testID="devices-remote-2fa-cancel" variant="ghost" label={t("取消", "Cancel")} onPress={cancel} />
    </If>
    <If when={!editing() && !needsCode() && busy() !== "oauth"}><Credentials account={a} /></If>
  </View>;
}

function Credentials(p: { account: Account }) {
  const {
    t,
    state,
    email,
    password,
    visible,
    busy,
    locked,
    submit,
    canSubmit,
    cancel,
    oauth,
    editServer,
    discover,
    failed,
    message,
  } = p.account;
  let passwordField: InputRef | undefined;
  return (
    <View style={{ gap: 12 }}>
      <ConnectionField label={t("邮箱", "Email")}>
        <Input
          {...inputLook({ style: field })}
          testID="devices-remote-email-input"
          accessibilityLabel={t("邮箱", "Email")}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoComplete="email"
          autoCorrect={false}
          autoCapitalize="none"
          disabled={locked()}
          value={email()}
          onChange={({ value }) => email.set(value)}
          returnKeyType="next"
          onSubmit={() => passwordField?.focus()}
        />
      </ConnectionField>
      <ConnectionField label={t("密码", "Password")}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Input
            {...inputLook({ style: { ...field, flex: 1, minWidth: 0, paddingRight: 46 } })}
            testID="devices-remote-password-input"
            ref={(node) => {
              passwordField = node;
            }}
            accessibilityLabel={t("密码", "Password")}
            disabled={locked()}
            value={password()}
            masked={!visible()}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            onChange={({ value }) => password.set(value)}
            onSubmit={submit}
          />
          <View style={{ position: "absolute", right: 4 }}>
            <RoundButton
              variant="secondary"
              size={platform.desktop ? 26 : 36}
              icon={visible() ? "eye-off" : "eye"}
              disabled={locked()}
              label={visible() ? t("隐藏密码", "Hide password") : t("显示密码", "Show password")}
              onPress={() => visible.set(!visible())}
            />
          </View>
        </View>
      </ConnectionField>
      <If when={!failed() && !!message()}>
        <ErrorText text={message()} />
      </If>
      <Button
        testID="devices-remote-password-submit"
        size={size}
        label={t("登录", "Sign in")}
        busy={busy() === "login"}
        disabled={!canSubmit()}
        onPress={submit}
      />
      <If when={busy() === "login"}>
        <Button
          testID="devices-remote-login-cancel"
          variant="ghost"
          label={t("取消", "Cancel")}
          onPress={cancel}
        />
      </If>
      <If when={busy() !== "login"}>
        <If when={busy() === "providers"}>
          <Caption center text={t("正在获取其他登录方式…", "Loading sign-in options…")} />
        </If>
        <If when={!!state()?.providers.length}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 }}>
              <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
              <Caption text={t("或", "or")} />
              <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
            </View>
            <View
              style={
                platform.desktop ? { flexDirection: "row", flexWrap: "wrap", gap: 8 } : { gap: 8 }
              }
            >
              <Each of={state()?.providers ?? []} key={(provider) => provider.id}>
                {(provider) => (
                  <ProviderButton
                    id={provider().id}
                    name={provider().displayName}
                    disabled={locked() || !!busy()}
                    label={t(
                      `使用 ${provider().displayName} 登录`,
                      `Sign in with ${provider().displayName}`,
                    )}
                    onPress={() => oauth(provider().id)}
                  />
                )}
              </Each>
            </View>
          </View>
        </If>
        <If when={!failed() && !!state()?.error && !busy() && !state()?.providers.length}>
          <Button
            testID="devices-remote-providers-retry"
            variant="ghost"
            label={t("重试其他登录方式", "Retry sign-in options")}
            onPress={discover}
          />
        </If>
        <Button
          testID="mobile-remote-edit-server"
          variant="ghost"
          disabled={locked()}
          label={t("更改服务器", "Change server")}
          onPress={editServer}
        />
      </If>
    </View>
  );
}

function ProviderButton(p: {
  id: string;
  name: string;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const look = {
    size,
    disabled: () => p.disabled,
    style: platform.desktop
      ? ({ flexBasis: "45%", flexGrow: 1, minWidth: 196, maxWidth: "100%" } as const)
      : undefined,
  };
  const iconSize = platform.desktop ? 16 : 20;
  return (
    <BaseButton
      testID={`devices-remote-oauth-${p.id}`}
      accessibilityLabel={p.label}
      disabled={p.disabled}
      onPress={p.onPress}
      {...buttonLook("secondary", look)}
    >
      <ProviderIcon id={p.id.toLowerCase()} name={p.name} size={iconSize} />
      <Text
        style={{
          ...buttonLabel("secondary", look),
          flex: 1,
          textAlign: "center",
          numberOfLines: 1,
        }}
      >
        {p.label}
      </Text>
      <View style={{ width: iconSize }} />
    </BaseButton>
  );
}

function SignOut(p: { account: Account }) {
  const { t, busy, connecting, logout } = p.account;
  return (
    <Button
      testID="devices-remote-logout"
      size="small"
      variant="ghost"
      label={t("退出登录", "Sign out")}
      disabled={!!busy() || connecting()}
      onPress={logout}
    />
  );
}

type HostIssue = ReturnType<typeof remoteIssue> | "version" | "disconnect";

function HostRow(p: {
  account: Account;
  host: () => RemoteAccountHost;
  remove: () => void;
  issue: () => HostIssue | null;
  report: (issue: HostIssue | null) => void;
}) {
  const { t, busy, connect, connected, connecting, disconnect, failed } = p.account;
  const host = p.host;
  const active = () => connected(host());
  const available = () => active() || (!!connect && host().online === true);
  const pending = signal<"connect" | "disconnect" | null>(null);
  const { issue, report } = p;
  const disabled = () =>
    !!pending() || connecting() || failed() || (!!busy() && busy() !== "refresh");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });

  async function activate() {
    if (disposed || disabled() || !available()) return;
    const operation = active() ? "disconnect" : "connect";
    report(null);
    pending.set(operation);
    try {
      if (operation === "disconnect") {
        if (!(await disconnect?.()) && !disposed) report("disconnect");
      } else {
        // The native client checks a fresh descriptor, membership and server authorization.
        const error = await connect?.(host());
        if (error && !disposed)
          report(error.includes("gateway/version") ? "version" : remoteIssue(error));
      }
    } catch {
      if (!disposed) report(operation === "disconnect" ? "disconnect" : "network");
    } finally {
      if (!disposed) pending.set(null);
    }
  }

  function detail() {
    const reason = issue();
    if (!reason) return "";
    if (reason === "disconnect")
      return t("无法断开连接，请重试。", "Could not disconnect. Try again.");
    if (active()) return "";
    if (!host().online)
      return reason === "approval"
        ? t(
            "请确认对方电脑已登录 DSH Remote，刷新列表后再重试。",
            "Check that the other computer is signed in to DSH Remote, then refresh the list and retry.",
          )
        : "";
    if (reason === "version")
      return t(
        "这台电脑未提供 NSH 会话连接。请在电脑上打开 NSH 桌面端并登录同一账号。",
        "This computer does not offer NSH sessions. Open NSH desktop there and sign in to the same account.",
      );
    if (reason === "approval")
      return t(
        "请在对方电脑的「设备」页为本设备点「授权会话」，然后在这里点「重试」。",
        "On the other computer, open Devices and allow session access for this device, then select Retry here.",
      );
    return remoteAdvice(reason, t);
  }

  function status() {
    if (pending() === "connect") return t("连接中…", "Connecting…");
    if (pending() === "disconnect") return t("断开中…", "Disconnecting…");
    if (active()) return t("已连接", "Connected");
    if (host().online === null) return t("状态未知", "Unknown");
    if (!host().online) return t("离线", "Offline");
    if (issue() === "approval") return t("等待授权", "Awaiting approval");
    if (issue() === "version") return t("需要 NSH 桌面端", "NSH desktop required");
    return t("在线", "Online");
  }
  const action = () =>
    active() ? t("断开", "Disconnect") : issue() ? t("重试", "Retry") : t("连接", "Connect");
  return (
    <View
      testID={"devices-remote-host-" + host().deviceId}
      style={{ borderTopWidth: 0.5, borderColor: colors.line, paddingTop: 12, gap: 6 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <BaseButton
          testID={available() ? "devices-remote-connect-" + host().deviceId : undefined}
          accessibilityLabel={available() ? action() + " " + host().name : host().name}
          disabled={disabled() || !available()}
          onPress={activate}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: platform.desktop ? 36 : 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Icon name="system" size={17} tint={colors.muted} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: "500", numberOfLines: 1 }}>
              {host().name}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
              <Caption
                text={[host().platform, host().harnessVersion].filter(Boolean).join(" · ")}
              />
              <Caption text={status()} />
            </View>
          </View>
        </BaseButton>
        <If when={available()}>
          <Button
            testID={"devices-remote-action-" + host().deviceId}
            size={platform.desktop ? "small" : undefined}
            variant="secondary"
            label={action()}
            busy={!!pending()}
            disabled={disabled()}
            onPress={activate}
          />
        </If>
        <Tool
          testID={"devices-remote-delete-" + host().deviceId}
          name="trash"
          label={t(`删除「${host().name}」`, `Delete ${host().name}`)}
          disabled={disabled() || !!busy()}
          onPress={p.remove}
        />
      </View>
      <If when={!!detail()}>
        <Caption text={detail()} error={issue() !== "approval"} />
      </If>
    </View>
  );
}

function Directory(p: { account: Account; inline?: boolean }) {
  const { t, state, server, busy, refresh, failed, connecting, message } = p.account;
  const deleting = signal<RemoteAccountHost | null>(null);
  const feedback = signal<{ host: RemoteAccountHost; issue: HostIssue } | null>(null);
  const issueFor = (host: RemoteAccountHost) => {
    const last = feedback();
    return last?.host.deviceId === host.deviceId && last.host.membershipId === host.membershipId
      ? last.issue
      : null;
  };
  const missing = () => feedback()?.issue === "approval" && !state()?.hosts.some(issueFor);
  const selected = () =>
    state()?.hosts.find(
      (h) => h.deviceId === deleting()?.deviceId && h.membershipId === deleting()?.membershipId,
    );
  const cancel = () => deleting.set(null);
  const blocked = () => !!busy() || connecting() || failed();
  const confirm = () => {
    const host = selected();
    if (!host || blocked()) return;
    cancel();
    if (issueFor(host)) feedback.set(null);
    void p.account.remove(host);
  };
  return (
    <View testID={p.inline ? "mobile-remote-signed-in" : undefined} style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              testID="devices-remote-account-name"
              style={{ fontSize: 14, lineHeight: 20, fontWeight: "600", color: colors.text }}
            >
              {state()?.account}
            </Text>
          </View>
          <If when={p.inline}>
            <SignOut account={p.account} />
          </If>
        </View>
        <Caption text={server()} />
        <If when={state()?.hosting}>
          <Caption
            text={
              state()?.online
                ? t("本机在线", "This computer is online")
                : busy() === "refresh"
                  ? t("本机正在连接…", "Connecting this computer…")
                  : t("本机离线", "This computer is offline")
            }
          />
        </If>
        <If when={!!message()}>
          <ErrorText text={message()} />
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Heading text={t("其他电脑", "Other computers")} />
        </View>
        <Button
          testID="devices-remote-refresh"
          icon="reload"
          variant="ghost"
          size={platform.desktop ? "small" : undefined}
          label={t("刷新", "Refresh")}
          busy={busy() === "refresh"}
          disabled={!!busy()}
          onPress={refresh}
        />
      </View>
      <If when={missing()}>
        <Caption
          text={t(
            `请确认「${feedback()?.host.name}」仍登录同一 DSH Remote 账号，然后刷新列表。`,
            `Check that “${feedback()?.host.name}” is still signed in to the same DSH Remote account, then refresh the list.`,
          )}
        />
      </If>
      <If
        when={
          !failed() &&
          !missing() &&
          !busy() &&
          (!state()?.error || state()?.error === "GATEWAY_FAILED") &&
          !state()?.hosts.length
        }
      >
        <Caption text={t("此账号暂无其他电脑。", "No other computers on this account.")} />
      </If>
      <Each of={state()?.hosts ?? []} key={(h) => h.deviceId + ":" + h.membershipId}>
        {(h) => (
          <HostRow
            account={p.account}
            host={h}
            remove={() => deleting.set(h())}
            issue={() => issueFor(h())}
            report={(issue) => feedback.set(issue ? { host: h(), issue } : null)}
          />
        )}
      </Each>
      <If when={selected()}>
        <DeviceDialog
          alert
          title={t(`删除「${selected()?.name}」？`, `Delete “${selected()?.name}”?`)}
          close={cancel}
        >
          <Caption
            text={[selected()?.platform, selected()?.harnessVersion, selected()?.deviceId]
              .filter(Boolean)
              .join(" · ")}
          />
          <Caption
            text={t(
              "此账号的所有客户端都将移除这台电脑。",
              "This computer will be removed from every client on this account.",
            )}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              flex={1}
              testID="devices-remote-delete-cancel"
              variant="secondary"
              label={t("取消", "Cancel")}
              onPress={cancel}
            />
            <Button
              flex={1}
              testID="devices-remote-delete-confirm"
              variant="danger"
              icon="trash"
              label={t("删除", "Delete")}
              disabled={blocked()}
              onPress={confirm}
            />
          </View>
        </DeviceDialog>
      </If>
    </View>
  );
}
