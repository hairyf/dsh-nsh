import { actionError } from "../../ui/action-error";
import { cleanup, Clipboard, openUrl, signal, Text, View } from "nsh";
import { Badge, Button, colors } from "../../../components/gallery-ui/index";
import { showAppNotice } from "../../ui/notice-toast";
import {
  accountProviderId,
  isOAuth,
  type OAuthAttempt,
  type OAuthId,
  type OAuthList,
} from "../../../shared/provider-auth";
import { credentialUnknown, type Provider } from "../../../shared/providers";
import { Actions, Field, Note, type PageProps, translator } from "../../pages/layout";
import { createAccount } from "../sessions/account-state";
import { Choice, row } from "./controls";
import type { RuntimeSetup } from "../../pages/runtime-setup";

export function createProviderAuth(store: PageProps["store"], ready: () => boolean) {
  const t = translator(store);
  const account = createAccount({ store, t });
  const data = signal<OAuthList | null>(null), failed = signal(false);
  let epoch = 0;
  cleanup(() => {
    epoch++;
  });
  const route = (id: string) => data()?.providers.find((item) => item.id === id);
  const signedIn = (id: string) =>
    id === accountProviderId ? account.signedIn() : !!route(id)?.authorized;
  async function refresh() {
    const request = ++epoch;
    try {
      const result = await store.requestAsync<OAuthList>("providers/oauthList");
      if (request === epoch) { data.set(result); failed.set(false); }
    } catch { if (request === epoch) failed.set(true); }
  }
  function update(result: OAuthList) {
    epoch++;
    data.set(result); failed.set(false); store.readCatalog(true);
  }
  async function save(provider: Provider) {
    if (!data() || !isOAuth(provider.id)) return false;
    const request = ++epoch;
    const result = await store.requestAsync<OAuthList>("providers/oauthSave", {
      id: provider.id, revision: data()!.revision, enabled: provider.enabled, models: provider.models,
    });
    if (request !== epoch) return false;
    update(result);
    return true;
  }
  function reset() { epoch++; data.set(null); failed.set(false); }
  return { store, account, route, signedIn, failed, refresh, update, save, reset, ready };
}
export type ProviderAuth = ReturnType<typeof createProviderAuth>;

export function StatusChip(p: { auth: ProviderAuth; provider: Provider }) {
  const t = translator(p.auth.store);
  const signed = () => p.auth.signedIn(p.provider.id);
  const label = () =>
    !p.auth.ready() || (isOAuth(p.provider.id) && !p.auth.route(p.provider.id))
        ? t("待同步", "Not synced")
        : signed()
          ? t("已登录", "Signed in")
          : credentialUnknown(p.provider)
            ? t("状态未知", "Status unknown")
            : p.provider.hasApiKey
              ? t("已配置", "Configured")
              : t("未配置", "Not configured");
  return (
    <View testID={`auth-status-${p.provider.id}`}>
      <Badge tone={signed() || p.provider.hasApiKey ? "up" : "neutral"} label={label()} />
    </View>
  );
}

export function ProviderLogin(p: {
  auth: ProviderAuth;
  provider: Provider;
  changed: () => void;
  setup?: RuntimeSetup;
}) {
  const { store, account } = p.auth,
    t = translator(store);
  const id = p.provider.id;
  if (!isOAuth(id))
    return (
      <View style={{ ...row, justifyContent: "space-between" }}>
        <StatusChip auth={p.auth} provider={p.provider} />
        <Button
          testID="deepseek-login"
          variant="secondary"
          label={account.signedIn() ? t("退出登录", "Sign out") : t("登录", "Sign in")}
          onPress={async () => {
            if (account.signedIn()) {
              account.confirmLogout();
              return;
            }
            if (p.setup?.configuring() && !(await p.setup.wait())) return;
            if (!account.signedIn()) account.start();
          }}
        />
      </View>
    );
  return <OAuthPanel id={id} auth={p.auth} provider={p.provider} changed={p.changed} />;
}

function OAuthPanel(p: { id: OAuthId; auth: ProviderAuth; provider: Provider; changed: () => void }) {
  const { store } = p.auth, t = translator(store), id = p.id;
  const attempt = signal<OAuthAttempt | null>(null), working = signal(false), confirm = signal(false);
  const answer = signal("");
  const route = () => p.auth.route(id), prompt = () => attempt()?.prompt;
  let timer: number | undefined, disposed = false, generation = 0, opened = "";
  function url() {
    try {
      const u = new URL(attempt()?.url ?? "");
      return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
    } catch { return ""; }
  }
  async function browser() {
    const target = url();
    if (!target) return;
    if (!(await openUrl(target).then(r => r.opened, () => false)) && !disposed && target === url()) actionError("provider-auth:" + id, t("无法打开授权页面，请重试。", "Unable to open the authorization page."), t);
  }
  function stop() { if (timer !== undefined) clearTimeout(timer); timer = undefined; }
  function cancel(attemptId?: string) {
    stop(); generation++; working.set(false); answer.set(""); attempt.set(null); opened = "";
    if (attemptId) void store.requestAsync("providers/oauthCancel", { id, attemptId }).catch(() => {
      if (!disposed) actionError("provider-auth:" + id, t("未能确认取消，请刷新状态。", "Cancel not confirmed. Refresh status."), t);
    });
  }
  cleanup(() => { disposed = true; cancel(attempt()?.attemptId); });
  async function step(kind: "Start" | "Poll" | "Answer") {
    stop(); const token = ++generation;
    const attemptId = attempt()?.attemptId;
    if (kind !== "Poll") working.set(true);
    try {
      const result = await store.requestAsync<OAuthAttempt>(`providers/oauth${kind}`, { id, attemptId, answer: kind === "Answer" ? answer() : undefined });
      if (disposed || token !== generation) {
        if (kind === "Start" && result.attemptId) cancel(result.attemptId);
        return;
      }
      if (kind === "Answer" || !result.prompt) answer.set("");
      if (result.status === "success") {
        attempt.set(null); await p.auth.refresh(); store.readCatalog(true); p.changed(); return;
      }
      if (result.status === "failed" || result.status === "cancelled") {
        attempt.set(null); answer.set("");
        if (result.status === "failed") actionError("provider-auth:" + id, t("授权失败或已过期，请重新登录。", "Authorization failed or expired. Sign in again."), t);
        return;
      }
      attempt.set(result);
      if (url() && url() !== opened) { opened = url(); void browser(); }
      timer = setTimeout(() => void step("Poll"), 1500);
    } catch {
      if (disposed || token !== generation) return;
      actionError("provider-auth:" + id, t("请求失败，请检查 DSH 连接并重试。", "Request failed. Check the DSH connection and retry."), t);
    } finally { if (token === generation) working.set(false); }
  }
  async function logout() {
    working.set(true);
    try {
      const result = await store.requestAsync<OAuthList>("providers/oauthLogout", { id });
      if (!disposed) { p.auth.update(result); p.changed(); confirm.set(false); }
    } catch { if (!disposed) actionError("provider-auth:" + id, t("退出失败，请重试。", "Sign-out failed. Please retry."), t); }
    finally { working.set(false); }
  }
  return <View style={{ gap: 10 }}>
    <Actions>
      <StatusChip auth={p.auth} provider={p.provider} />
      <If when={p.auth.signedIn(id)} else={<If when={!attempt()}>
        <Button testID="oauth-login" label={t("登录", "Sign in")} busy={working()} disabled={!route()?.available} onPress={() => { opened = ""; void step("Start"); }} />
      </If>}>
        <Button testID="oauth-logout" variant={confirm() ? "danger" : "secondary"} label={confirm() ? t("确认退出", "Confirm sign-out") : t("退出登录", "Sign out")} disabled={working()} onPress={() => confirm() ? void logout() : confirm.set(true)} />
        <If when={confirm()}><Button variant="ghost" label={t("取消", "Cancel")} onPress={() => confirm.set(false)} /></If>
      </If>
      <If when={!attempt() && p.auth.ready()}><Button variant="ghost" label={t("刷新状态", "Refresh status")} disabled={working()} onPress={() => void p.auth.refresh()} /></If>
    </Actions>
    <If when={p.auth.failed() || route()?.available === false}><Note error text={t("当前 DSH 未提供此授权方式，请检查引擎版本并重启。", "This authorization method is unavailable. Check the DSH version and restart.")} /></If>
    <If when={attempt()}>
      <Note text={attempt()?.message || t("等待授权…", "Waiting for authorization…")} />
      <If when={attempt()?.code}><Actions>
        <Text style={{ color: colors.text, fontFamily: "monospace", fontSize: 20 }}>{attempt()?.code}</Text>
        <Button variant="secondary" label={t("复制验证码", "Copy code")} onPress={() => void Clipboard.writeText(attempt()!.code!).catch(() => "failed").then(v => {
          if (disposed) return;
          if (v === "failed") showAppNotice(t("复制失败", "Copy failed"), "", "error");
          else showAppNotice(t("验证码已复制", "Code copied"), "", "success");
        })} />
      </Actions></If>
      <If when={prompt()}>
        <Note text={prompt()!.message} />
        <If when={prompt()?.kind === "select"} else={<Field testID="oauth-answer" secret value={answer()} change={v => answer.set(v)} />}>
          <Choice settings label={prompt()!.message} items={(prompt()?.options ?? []).map(o => ({ value: o.id, title: o.label }))} value={answer()} change={v => answer.set(v)} />
        </If>
      </If>
      <Actions>
        <If when={prompt()}><Button testID="oauth-submit" label={t("继续", "Continue")} disabled={!answer() || working()} onPress={() => void step("Answer")} /></If>
        <If when={url()}><Button variant="secondary" label={t("打开授权页面", "Open authorization page")} onPress={() => void browser()} /></If>
        <Button variant="secondary" label={t("刷新状态", "Refresh status")} disabled={working()} onPress={() => void step("Poll")} />
        <Button testID="oauth-cancel" variant="ghost" label={t("取消", "Cancel")} onPress={() => cancel(attempt()?.attemptId)} />
      </Actions>
    </If>
  </View>;
}
