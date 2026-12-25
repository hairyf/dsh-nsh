import { cleanup, openUrl, platform, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { alpha, Badge, Button, colors, Icon, inputLook, Press } from "../../../components/gallery-ui/index";
import { pane } from "./devices/parts";
import type { DshStore } from "../../../shared/app-store";
import type { RemoteAccountRpc, RemoteAccountSnapshot } from "../../../shared/contracts/remote-account";
import { Actions, Field, translator } from "./layout";

type Action = Exclude<keyof RemoteAccountRpc, "remote/accountOpen">;
const defaultServer = "https://dsh.r2049.cn";

export function RemoteAccountCard(props: { store: DshStore; onSignedInChange?: (signedIn: boolean) => void }) {
  const store = props.store;
  const t = translator(store);
  const state = signal<RemoteAccountSnapshot | null>(null);
  const expanded = signal(false);
  const editServer = signal(false);
  const oauth = (providerId: string) => {
    clearFields();
    shouldOpen = true;
    run("remote/accountOAuth", { serverUrl: server(), providerId });
  };
  const server = signal(defaultServer);
  const email = signal("");
  const password = signal("");
  const code = signal("");
  const visible = signal(false);
  const browserError = signal(false);
  const signedIn = () => !!state()?.signedIn;
  const busy = () => state()?.busy;
  const locked = () => !!busy() && busy() !== "providers";
  const needsCode = () => !!state()?.needs2fa;
  const waiting = () => busy() === "oauth";
  const host = () => (state()?.serverUrl || defaultServer).replace(/^https?:\/\//, "");
  const edited = () => (server().trim() || defaultServer) !== (state()?.serverUrl || defaultServer);
  let disposed = false;
  let shouldOpen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearFields = () => {
    password.set("");
    code.set("");
    visible.set(false);
    browserError.set(false);
  };

  async function openBrowser() {
    const result = store.call<{ loginUrl: string }>("remote/accountOpen");
    if (!result) return;
    const opened = await openUrl(result.loginUrl).then(r => r.opened, () => false);
    if (!disposed && waiting()) browserError.set(!opened);
  }

  function run<K extends Action>(action: K, params: RemoteAccountRpc[K][0]) {
    if (disposed) return;
    const next = store.call<RemoteAccountSnapshot>(action, params);
    if (!next) return;
    const prev = state();
    state.set(next);
    if (prev?.serverUrl !== next.serverUrl || (action === "remote/accountSetServer" && !next.error)) {
      server.set(next.serverUrl);
      if (action === "remote/accountSetServer" && !next.error) editServer.set(false);
    }
    if (!prev && (next.busy || next.needs2fa)) expanded.set(true);
    if (prev?.signedIn !== next.signedIn) {
      clearFields();
      if (next.signedIn) expanded.set(false);
      props.onSignedInChange?.(next.signedIn);
    }
    if (shouldOpen && next.waitingForBrowser) {
      shouldOpen = false;
      void openBrowser();
    }
    if (next.busy !== "oauth") shouldOpen = false;
    if (timer !== undefined) clearTimeout(timer);
    if (next.busy || next.signedIn) {
      timer = setTimeout(() => run("remote/accountStatus", {}), next.busy ? (next.waitingForBrowser ? 500 : 180) : 30_000);
    }
  }
  run("remote/accountStatus", {});
  cleanup(() => {
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    clearFields();
  });

  const cancel = () => {
    clearFields();
    shouldOpen = false;
    run("remote/accountCancel", {});
  };
  const toggle = () => {
    expanded.set(!expanded());
    if (!expanded()) cancel();
    else run("remote/accountProviders", { serverUrl: server() });
  };
  const submit = () => {
    if (locked() || (!platform.desktop && edited())) return;
    if (needsCode()) {
      if (!code().trim()) return;
      run("remote/accountVerify", { code: code().trim() });
    } else {
      if (!email().trim() || !password()) return;
      run("remote/accountLogin", { serverUrl: server(), email: email().trim(), password: password() });
    }
    clearFields();
  };
  const message = () => {
    switch (state()?.error) {
      case "INVALID_SERVER": return t("请输入服务器根地址。仅本机或内网可使用 HTTP。", "Enter a server origin. HTTP is allowed only on local networks.");
      case "AUTH_INVALID": return needsCode() ? t("验证码无效，请重试。", "Invalid code. Try again.") : t("邮箱或密码不正确。", "Check your email and password.");
      case "SESSION_EXPIRED": return t("登录已失效，请重新登录。", "Session expired. Sign in again.");
      case "LOGIN_EXPIRED": return t("授权已过期，请重新登录。", "Authorization expired. Start again.");
      case "RATE_LIMITED": return t("请求过于频繁，请稍后再试。", "Too many requests. Try again later.");
      case "REVOKE_FAILED": return t("本机已退出，未能确认服务器已撤销设备。", "Signed out locally. Server revocation could not be confirmed.");
      case "CONNECTION_FAILED": return t("无法连接远程服务器，请检查地址和网络。", "Cannot reach the Remote server. Check its address and your connection.");
      case "INVALID_MESSAGE": return t("服务器返回了无效数据。", "Invalid response from the Remote server.");
      default: return t("远程服务请求失败，请重试。", "Remote request failed. Try again.");
    }
  };

  return <View testID="devices-remote-account-card" style={{ ...pane(), paddingLeft: platform.desktop ? 22 : 18, paddingRight: platform.desktop ? 20 : 18, paddingVertical: 16, gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
      <Icon name="person" tint={colors.muted} size={17} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>DSH Remote</Text>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <If when={!signedIn()}>
            <View testID="devices-remote-server-badge"><Badge label={host()} /></View>
            <View testID="devices-remote-optional-badge"><Badge label={t("可选", "Optional")} /></View>
          </If>
          <If when={signedIn()}><View testID="devices-remote-status"><Badge label={t("已登录", "Signed in")} /></View></If>
        </View>
      </View>
      <If when={!signedIn() && !waiting()}>
        <View testID="devices-remote-expand">
          <If when={platform.desktop} else={
            <Press testID="mobile-remote-toggle" disabled={locked()} onPress={toggle} accessibilityLabel={expanded() ? t("收起", "Collapse") : t("登录", "Sign in")}
              hoverStyle={{ backgroundColor: alpha(colors.text, 0.1) }}
              style={{ height: 36, paddingHorizontal: 14, borderRadius: 10, backgroundColor: alpha(colors.text, 0.06), alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{expanded() ? t("收起", "Collapse") : t("登录", "Sign in")}</Text>
            </Press>
          }>
            <Button size="small" variant="ghost" label={expanded() ? t("收起", "Collapse") : t("登录", "Sign in")}
              disabled={locked()} onPress={toggle} />
          </If>
        </View>
      </If>
      <If when={signedIn()}>
        <View testID="devices-remote-refresh"><Button icon="undo" size="small" variant="ghost" label={t("刷新", "Refresh")}
          busy={busy() === "refresh"} onPress={() => run("remote/accountRefresh", {})} /></View>
        <View testID="devices-remote-logout">
          <If when={platform.desktop} else={
            <Press disabled={!!busy()} onPress={() => run("remote/accountLogout", {})} accessibilityLabel={t("退出", "Sign out")}
              hoverStyle={{ backgroundColor: alpha(colors.text, 0.1) }}
              style={{ height: 36, paddingHorizontal: 14, borderRadius: 10, backgroundColor: alpha(colors.text, 0.06), alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("退出", "Sign out")}</Text>
            </Press>
          }>
            <Button size="small" variant="ghost" label={t("退出", "Sign out")} disabled={!!busy()}
              onPress={() => run("remote/accountLogout", {})} />
          </If>
        </View>
      </If>
    </View>
    <If when={!signedIn()}>
      <Text style={{ fontSize: 12, lineHeight: 17, color: colors.muted }}>{t("用同一账号跨网连多台电脑，也支持自建服务端", "Connect multiple computers across networks with one account, or use a self-hosted server")}</Text>
      <If when={expanded()}>
        <View style={{ marginTop: 6, gap: 10, borderTopWidth: 0.5, borderColor: colors.line, paddingTop: 12 }}>
          <If when={!waiting() && !needsCode()}>
            <If when={platform.desktop || editServer() || (!!state() && edited())}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("服务器地址", "Server URL")}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1 }}><Field value={server()} testID="devices-remote-server-input" hint={defaultServer}
                change={value => { if (!locked()) { server.set(value); clearFields(); } }} /></View>
              <View testID="devices-remote-server-apply"><Button variant="secondary" label={t("应用", "Apply")} busy={busy() === "providers" && !edited()} disabled={locked()}
                onPress={() => run("remote/accountSetServer", { serverUrl: server() })} /></View>
            </View>
            </If>
            <If when={platform.desktop && !!state()?.providers.length && !edited()}>
              <Actions><Each of={state()?.providers ?? []} key={p => p.id}>{provider =>
                <View testID={`devices-remote-oauth-${provider().id}`}>
                  <Button icon="external" disabled={!!busy()} variant={provider().id === state()?.providers[0]?.id ? "primary" : "secondary"}
                    label={t(`使用 ${provider().displayName} 登录`, `Sign in with ${provider().displayName}`)} onPress={() => oauth(provider().id)} />
                </View>
              }</Each></Actions>
            </If>
            <If when={platform.desktop}><Text style={{ fontSize: 12, color: colors.muted }}>{t("邮箱密码登录", "Email & password")}</Text></If>
            <Field value={email()} testID="devices-remote-email-input" hint={t("邮箱", "Email")} change={v => email.set(v)} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Input {...inputLook({ style: { flex: 1, paddingRight: platform.desktop ? 10 : 44 } })} testID="devices-remote-password-input" accessibilityLabel={t("密码", "Password")} placeholder={t("密码", "Password")}
                value={password()} masked={!visible()} autoCapitalize="none" autoCorrect={false} onChange={({ value }) => password.set(value)} onSubmit={submit} />
              <Press style={platform.desktop ? {} : { position: "absolute", right: 0, width: 42, height: 42, alignItems: "center", justifyContent: "center" }} onPress={() => visible.set(!visible())} accessibilityLabel={visible() ? t("隐藏密码", "Hide password") : t("显示密码", "Show password")} hitSlop={6}>
                <Icon name={visible() ? "eye-off" : "eye"} tint={colors.muted} size={17} />
              </Press>
            </View>
            <View testID="devices-remote-password-submit" style={{ flexDirection: "row", alignSelf: platform.desktop ? "flex-end" : "stretch" }}>
              <Button flex={platform.desktop ? undefined : 1} label={t("登录", "Sign in")} busy={busy() === "login"} disabled={locked() || (!platform.desktop && edited()) || !email().trim() || !password()} onPress={submit} />
            </View>
            <If when={!platform.desktop}>
              <If when={!!state()?.providers.length && !edited()}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 4 }}>
                  <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                  <Text style={{ fontSize: 12, color: colors.muted }}>{t("其他登录方式", "Or continue with")}</Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                  <Each of={state()?.providers ?? []} key={p => p.id}>{provider =>
                    <Press testID={`devices-remote-oauth-${provider().id}`} disabled={!!busy()} onPress={() => oauth(provider().id)}
                      accessibilityLabel={t(`使用 ${provider().displayName} 登录`, `Sign in with ${provider().displayName}`)}
                      style={{ width: state()?.providers.length === 1 ? "100%" : "48%", minHeight: 44, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 10,
                        flexDirection: "row", gap: 6, backgroundColor: alpha(colors.text, 0.055), alignItems: "center", justifyContent: "center" }}>
                      <Icon name="external" size={14} tint={colors.muted} />
                      <Text style={{ flexShrink: 1, textAlign: "center", fontSize: 14, fontWeight: "500", color: colors.text }}>{provider().displayName}</Text>
                    </Press>
                  }</Each>
                </View>
              </If>
              <Press testID="mobile-remote-edit-server" disabled={locked()} onPress={() => {
                if (editServer() || edited()) { server.set(state()?.serverUrl || defaultServer); editServer.set(false); }
                else editServer.set(true);
              }} style={{ minHeight: 40, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: colors.muted, fontSize: 13 }}>{editServer() || edited() ? t("取消修改", "Cancel changes") : t("更改服务器", "Change server")}</Text>
              </Press>
            </If>
          </If>
          <If when={needsCode()}>
            <Input {...inputLook()} testID="devices-remote-2fa-input" placeholder={t("请输入双重验证码", "Enter your two-factor code")} value={code()}
              autoCorrect={false} masked onChange={({ value }) => code.set(value)} onSubmit={submit} />
            <Actions>
              <Button variant="ghost" label={t("取消", "Cancel")} disabled={!!busy()} onPress={cancel} />
              <View testID="devices-remote-2fa-submit"><Button label={t("验证", "Verify")} busy={busy() === "verify"} disabled={!code().trim()} onPress={submit} /></View>
            </Actions>
          </If>
          <If when={waiting()}>
            <View testID="devices-remote-oauth-waiting" style={{ gap: 10 }}>
              <Text style={{ color: colors.text, fontSize: 13 }}>{browserError() ? t("无法打开浏览器，请重试。", "Browser could not open. Try again.") : t("等待浏览器授权…", "Waiting for browser approval…")}</Text>
              <Actions>
                <View testID="devices-remote-oauth-reopen"><Button icon="external" label={t("重新打开浏览器", "Reopen browser")} variant="secondary" disabled={!state()?.waitingForBrowser} onPress={openBrowser} /></View>
                <View testID="devices-remote-oauth-cancel"><Button variant="ghost" label={t("取消", "Cancel")} onPress={cancel} /></View>
              </Actions>
            </View>
          </If>
        </View>
      </If>
    </If>
    <If when={signedIn()}>
      <Text testID="devices-remote-account-name" style={{ fontSize: 12, color: colors.text, numberOfLines: 1 }}>{state()?.account} · {host()}</Text>
      <View style={{ marginTop: 6, paddingTop: 10, borderTopWidth: 0.5, borderColor: colors.line, gap: 7 }}>
        <Actions><Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>{t("同账号的其他主机", "Other hosts on this account")}</Text>
          <If when={!!state()?.hosts.length}><Badge label={String(state()?.hosts.length)} /></If>
        </Actions>
        <If when={!busy() && !state()?.error && !state()?.hosts.length}>
          <Text style={{ fontSize: 12, lineHeight: 17, color: colors.muted }}>{t("暂无其他主机，点刷新获取最新列表", "No other hosts yet — click refresh to check")}</Text>
        </If>
        <Each of={state()?.hosts ?? []} key={h => h.deviceId}>{h =>
          <View testID={`devices-remote-host-${h().deviceId}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 5 }}>
            <Icon name="system" size={17} tint={colors.muted} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: colors.text, fontSize: 13, fontWeight: "500", numberOfLines: 1 }}>{h().name}</Text>
              <Text style={{ color: colors.muted, fontSize: 12, numberOfLines: 1 }}>{[h().platform,h().harnessVersion].filter(Boolean).join(" · ")}</Text>
            </View>
            <Badge label={h().online ? t("在线", "Online") : t("离线", "Offline")} />
          </View>
        }</Each>
      </View>
    </If>
    <If when={!!state()?.error}><Text testID="devices-remote-error" style={{ fontSize: 12, lineHeight: 17, color: colors.danger }}>{message()}</Text></If>
  </View>;
}
