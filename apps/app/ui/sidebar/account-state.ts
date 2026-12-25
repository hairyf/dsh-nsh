import { Clipboard, cleanup, colorScheme, computed, effect, openUrl, signal, untracked } from "nsh";
import type { AccountRpc, AccountSnapshot, AccountView, ProfileResult } from "../../../../shared/contracts/account";
import type { Sidebar } from "./sidebar-state";
import { accountAvailable, activeAttempt, authorizationUrl, profileName, signInError } from "./account-model";

export function createAccount({ store, t }: Sidebar) {
  const enabled = computed(() => accountAvailable(store.activeSessionId(), store.transcript().backend, store.settings().activeBackend));
  const host = computed(() => enabled() && !store.starting() && store.runtime().connected
    ? `${store.runtime().profile}:${store.runtime().dshPid}:${store.runtime().dshUrl}` : "");
  const view = signal<AccountView | null>(null);
  const profile = signal<ProfileResult>(null);
  const problem = signal<AccountSnapshot["problem"]>(null);
  const dialog = signal<"login" | "logout" | null>(null);
  const tasks = signal<boolean | null>(null);
  const hint = signal("");
  const error = signal("");
  const signedIn = () => view()?.status === "credential-stored";
  const attempt = () => activeAttempt(view());
  const title = () => !enabled() ? t("更多", "More") : signedIn()
    ? profileName(profile()) || t("DeepSeek 账户", "DeepSeek account")
    : attempt() ? t("登录中…", "Signing in…") : t("登录 DeepSeek", "Sign in to DeepSeek");
  const metadata = () => ({ locale: store.settings().lang, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 });
  const request = <K extends keyof AccountRpc>(action: K, params: AccountRpc[K][0]) =>
    store.request<AccountRpc[K][1]>(action, params);
  let subscription: string | undefined;
  let revision = -1;
  let credentialsRevision = 0;
  let owned: string | undefined;
  let opened: string | undefined;
  let deadline = 0;
  let hostTimer: number | undefined;
  function stopWaiting() {
    if (hostTimer !== undefined) clearTimeout(hostTimer);
    hostTimer = undefined;
  }
  cleanup(stopWaiting);
  const link = () => authorizationUrl(attempt(), colorScheme(), Date.now());

  async function browser(copy = false) {
    const url = link();
    if (!url) return;
    const id = attempt()?.id;
    let result = "";
    try {
      if (copy) {
        result = await Clipboard.writeText(url) === "failed" ? t("无法复制链接。", "Could not copy link.") : t("已请求复制登录链接。", "Login link sent to clipboard.");
      } else if (!(await openUrl(url)).opened) result = t("未能打开浏览器，请复制链接。", "Could not open browser. Copy the link instead.");
    } catch { result = t("操作失败，请重试。", "Action failed. Please retry."); }
    if (attempt()?.id === id) hint.set(result);
  }

  function accept(next: AccountView, details: ProfileResult = null, changed = false) {
    const previous = view();
    view.set(next);
    profile.set(details);
    problem.set(null);
    const active = attempt();
    if (owned && active?.id === owned) {
      if (active.expiresAt) deadline = active.expiresAt + 15_000;
      if (active.phase === "waiting-browser" && active.authorizeUrl && opened !== active.authorizeUrl && link()) {
        opened = active.authorizeUrl;
        void browser();
      }
      return;
    }
    const completed = !!owned && next.attempt?.id === owned;
    const interrupted = owned && !completed;
    owned = opened = undefined;
    if (signedIn()) {
      if (dialog() === "login") dialog.set(null);
      if (completed) {
        try { request("account/initializeDefaultModel", {}); }
        catch { store.showNotice("DeepSeek", t("已登录，请手动选择可用模型。", "Signed in. Choose an available model manually."), "warning"); }
      }
    } else if (completed && (next.attempt?.phase === "failed" || next.attempt?.phase === "expired")) {
      error.set(signInError(next.attempt, t));
    } else if (interrupted || (!active && (dialog() === "logout" || next.attempt?.phase === "cancelled"))) dialog.set(null);
    if (changed || (completed && signedIn()) || (previous && previous.status !== next.status)) store.readCatalog(true);
  }

  // The native bridge is synchronous: watch reads only the latest in-memory
  // projection. The mux and profile fetch run on Rust's background runtime.
  function read(refresh = false) {
    if (!host()) return;
    try {
      const snap = request("account/watch", { ...metadata(), subscription, refresh });
      subscription = snap.subscription;
      if (!refresh && revision === snap.revision && !problem()) return;
      revision = snap.revision;
      problem.set(snap.problem);
      const changed = snap.credentialsRevision !== credentialsRevision;
      credentialsRevision = snap.credentialsRevision;
      if (snap.state) accept(snap.state, snap.profile, changed);
      else if (snap.problem) { view.set(null); profile.set(null); }
    } catch { problem.set("disconnected"); view.set(null); profile.set(null); }
  }

  function refresh() {
    if (!host()) { store.ensureRuntime(); return; }
    hint.set(""); error.set("");
    try {
      accept(request("account/getState", {}));
      read(true);
    } catch {
      problem.set("disconnected"); error.set(t("无法刷新登录状态。", "Could not refresh account status."));
      if (!dialog()) store.showNotice("DeepSeek", error(), "warning");
    }
  }

  function start() {
    stopWaiting();
    dialog.set("login"); hint.set(""); error.set("");
    if (!host()) {
      hostTimer = setTimeout(() => {
        hostTimer = undefined;
        error.set(t("等待本机 DSH 超时，请重试。", "Local DSH took too long to start. Try again."));
      }, 90_000);
      store.ensureRuntime();
      return;
    }
    try {
      // The menu may still be showing a disconnected or starting snapshot.
      // Don't replace an existing grant when the user meant to sign in.
      const current = request("account/getState", {});
      if (current.status === "credential-stored") { accept(current); read(true); return; }
      const next = request("account/startSignIn", metadata());
      owned = next.attempt?.id;
      opened = undefined;
      deadline = Date.now() + 11 * 60_000;
      let latest = next;
      if (activeAttempt(next)) {
        try { latest = request("account/getState", {}); }
        catch { /* A fresh watch below will reconcile the accepted start. */ }
      }
      accept(latest);
      if (!signedIn() && !activeAttempt(latest) && !error()) error.set(signInError(latest.attempt, t));
      read(true);
    } catch { error.set(t("无法开始登录，请检查本机 DSH 账户服务。", "Could not start sign-in. Check the local DSH account service.")); }
  }

  function cancel() {
    stopWaiting();
    const id = owned;
    if (id && host()) {
      try {
        accept(request("account/cancelSignIn", { attemptId: id }));
        read(true);
      } catch {
        owned = opened = undefined;
        error.set(t("取消未确认，请刷新状态。", "Cancellation not confirmed. Refresh account status.")); return;
      }
    }
    dialog.set(null);
  }

  function confirmLogout() {
    error.set("");
    try { tasks.set(request("account/hasRunningAccountTasks", {})); }
    catch { tasks.set(null); }
    dialog.set("logout");
  }
  function logout() {
    try {
      const state = request("account/signOut", metadata());
      accept(state);
      if (state.status !== "signed-out") error.set(t("尚未退出登录，请刷新状态。", "Still signed in. Refresh account status."));
      read(true);
    } catch { error.set(t("退出登录失败，请刷新账户状态。", "Sign-out failed. Refresh account status.")); }
  }

  effect(() => {
    const current = host();
    const selected = enabled();
    return untracked(() => {
      if (!selected) stopWaiting();
      if (!current) {
        if (hostTimer === undefined) dialog.set(null);
        return;
      }
      read();
      if (hostTimer !== undefined) start();
      const timer = setInterval(() => {
        read();
        if (owned && Date.now() > deadline) {
          refresh();
          if (owned) {
            cancel();
            if (!signedIn()) { dialog.set("login"); error.set(t("登录超时，请重试。", "Sign-in timed out. Try again.")); }
          }
        }
      }, 600);
      return () => {
        clearInterval(timer);
        if (subscription) store.call("account/unwatch", { subscription });
        subscription = owned = opened = undefined;
        revision = -1;
        credentialsRevision = 0;
        view.set(null); profile.set(null); problem.set(null); dialog.set(null);
      };
    });
  });
  return { enabled, host, profile, problem, dialog, tasks, error, hint, signedIn, attempt, title, link,
    browser, refresh, start, cancel, confirmLogout, logout };
}
