import { cleanup, Clipboard, openUrl, platform, signal } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type {
  RemoteAccountHost,
  RemoteAccountRpc,
  RemoteAccountSnapshot,
} from "../../shared/contracts/remote-account";
import { translator } from "./layout";

export const defaultServer = "https://dsh.r2049.cn";
type Action = Exclude<keyof RemoteAccountRpc, "remote/accountOpen">;
export interface RemoteAccountProps {
  store: DshStore;
  inlineLogin?: boolean;
  onSignedInChange?: (signedIn: boolean) => void;
  onRemoved?: (deviceId: string) => void;
  onConnect?: (host: RemoteAccountHost) => Promise<void | string>;
  onDisconnect?: () => boolean | Promise<boolean>;
  connecting?: () => boolean;
}

/** Both surfaces observe the native account worker. Only user actions start authentication. */
export function remoteAccount(props: RemoteAccountProps) {
  const { store } = props;
  const t = translator(store);
  const state = signal<RemoteAccountSnapshot | null>(null);
  const expanded = signal(!!props.inlineLogin);
  const editing = signal(false);
  const draft = signal("");
  const email = signal("");
  const password = signal("");
  const visible = signal(false);
  const code = signal("");
  const failed = signal(false);
  const opening = signal(false);
  const browserFailed = signal(false);
  const copyResult = signal("");
  const removing = signal(false);
  const signedIn = () => !!state()?.signedIn;
  const busy = () => (removing() ? "remove" : state()?.busy);
  const needsCode = () => !!state()?.needs2fa;
  const server = () => state()?.serverUrl ?? "";
  // The worker permits login and switching server to supersede discovery, but not OAuth.
  const locked = () => !server() || failed() || (!!busy() && busy() !== "providers");
  const canSubmit = () => !locked() && !editing() && !signedIn() && (needsCode() ? !!code().trim() : !!email().trim() && !!password());
  let disposed = false;
  let revision = 0;
  let browserAttempt = 0;
  let autoOpen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearSecrets() {
    password.set("");
    code.set("");
    visible.set(false);
  }

  function resetForm() {
    clearSecrets();
    email.set("");
    draft.set("");
    editing.set(false);
  }

  function resetBrowser() {
    browserAttempt++;
    autoOpen = false;
    browserFailed.set(false);
    copyResult.set("");
    opening.set(false);
  }

  async function openBrowser() {
    if (disposed || busy() !== "oauth" || !state()?.waitingForBrowser || opening()) return;
    const attempt = ++browserAttempt;
    opening.set(true);
    browserFailed.set(false);
    copyResult.set("");
    let opened = false;
    try {
      const { loginUrl } = store.request<{ loginUrl: string }>("remote/accountOpen");
      opened = (await openUrl(loginUrl)).opened;
    } catch { /* Never expose the authorization URL or native error. */ }
    if (disposed || attempt !== browserAttempt) return;
    opening.set(false);
    browserFailed.set(!opened && !!state()?.waitingForBrowser);
  }

  async function copyLoginLink() {
    if (disposed || busy() !== "oauth" || !state()?.waitingForBrowser || opening()) return;
    const attempt = browserAttempt;
    let result = "failed";
    try {
      const { loginUrl } = store.request<{ loginUrl: string }>("remote/accountOpen");
      result = await Clipboard.writeText(loginUrl);
    } catch {
      result = "failed";
    }
    if (disposed || attempt !== browserAttempt || !state()?.waitingForBrowser) return;
    if (result === "written") copyResult.set(t("已复制链接", "Link copied"));
    else if (result === "requested") copyResult.set(t("已请求复制", "Copy requested"));
    else copyResult.set(t("复制失败，请重试", "Copy failed. Retry"));
  }

  const status = () => run("remote/accountStatus", {});
  const discover = () => {
    if (!locked() && !busy() && !signedIn() && !needsCode() && !editing()) {
      void run("remote/accountProviders", { serverUrl: server() });
    }
  };

  async function run<K extends Action>(action: K, params: RemoteAccountRpc[K][0]) {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    const request = ++revision;
    let next: RemoteAccountSnapshot;
    try {
      next =
        action === "remote/accountStatus" ||
        action === "remote/accountLogout" ||
        action === "remote/accountRemoveHost" ||
        (platform.desktop && (action === "remote/accountLogin" || action === "remote/accountOAuth"))
          ? await store.requestAsync<RemoteAccountSnapshot>(action, params)
          : store.request<RemoteAccountSnapshot>(action, params);
      if (!next?.serverUrl) throw Error();
    } catch {
      // Re-read status on retry, never replay credentials or a possibly committed mutation.
      if (!disposed && request === revision) {
        clearSecrets();
        failed.set(true);
      }
      return;
    }
    if (disposed || request !== revision) return;
    const prev = state();
    failed.set(false);
    if (
      prev?.serverUrl !== next.serverUrl ||
      prev?.signedIn !== next.signedIn ||
      (action === "remote/accountSetServer" && !next.error)
    ) {
      resetForm();
    }
    state.set(next);
    if (
      action === "remote/accountRemoveHost" &&
      !next.error &&
      !next.busy &&
      "deviceId" in params &&
      !next.hosts.some((host) => host.deviceId === params.deviceId)
    ) {
      props.onRemoved?.(String(params.deviceId));
    }
    if (next.signedIn) expanded.set(!!props.inlineLogin);
    else if (!prev && (next.busy || next.needs2fa)) expanded.set(true);
    if (prev?.signedIn !== next.signedIn) props.onSignedInChange?.(next.signedIn);
    if (disposed) return;
    if (next.busy !== "oauth" && (prev?.busy === "oauth" || autoOpen)) resetBrowser();
    else if (autoOpen && next.waitingForBrowser) {
      autoOpen = false;
      void openBrowser();
    }
    if (next.busy || next.signedIn) {
      timer = setTimeout(status, next.busy ? (next.waitingForBrowser ? 500 : 180) : 5_000);
    } else if (
      expanded() &&
      !next.needs2fa &&
      !next.error &&
      !next.providers.length &&
      (!prev || prev.signedIn || prev.busy === "logout" || action === "remote/accountCancel")
    ) {
      // accountSetServer already starts discovery; a valid empty list must not loop.
      discover();
    }
  }

  function cancel() {
    resetForm();
    resetBrowser();
    void run("remote/accountCancel", {});
  }

  async function remove(host: RemoteAccountHost) {
    if (disposed || !signedIn() || busy() || props.connecting?.()) return;
    const { deviceId, membershipId } = host;
    removing.set(true);
    try {
      await run("remote/accountRemoveHost", { deviceId, membershipId });
    } finally {
      removing.set(false);
    }
  }

  function toggle() {
    if (locked() || signedIn()) return;
    expanded.set(!expanded());
    if (!expanded()) cancel();
    else if (!state()?.providers.length) discover();
  }

  function editServer() {
    if (editing()) {
      if (state()?.error === "INVALID_SERVER") cancel();
      else resetForm();
    } else if (!locked() && !needsCode() && !signedIn()) {
      clearSecrets();
      draft.set(server());
      editing.set(true);
    }
  }

  function applyServer() {
    if (locked() || !editing()) return;
    void run("remote/accountSetServer", { serverUrl: draft().trim() || defaultServer });
  }

  function submit() {
    if (!canSubmit()) return;
    if (needsCode()) void run("remote/accountVerify", { code: code().trim() });
    else
      void run("remote/accountLogin", {
        serverUrl: server(),
        email: email().trim(),
        password: password(),
        host: platform.desktop,
      });
    clearSecrets();
  }

  function oauth(providerId: string) {
    if (locked() || busy() || editing() || signedIn() || needsCode() || !state()?.providers.some(p => p.id === providerId)) return;
    clearSecrets();
    autoOpen = true;
    void run("remote/accountOAuth", { serverUrl: server(), providerId, host: platform.desktop });
  }

  function message() {
    if (failed()) return t("无法获取账号状态。", "Could not read account status.");
    if (browserFailed() && state()?.waitingForBrowser)
      return t("无法打开浏览器。", "Could not open the browser.");
    const error = state()?.error || state()?.hostError;
    if (!error || (editing() && error !== "INVALID_SERVER")) return "";
    switch (error) {
      case "INVALID_SERVER":
        return t(
          "请输入服务器根地址。仅本机或内网可用 HTTP。",
          "Enter a server origin. HTTP is only for local networks.",
        );
      case "AUTH_INVALID":
        return needsCode()
          ? t("验证码无效，请重试。", "Invalid code. Try again.")
          : t("邮箱或密码不正确。", "Check your email and password.");
      case "SESSION_EXPIRED":
        return t("登录已失效，请重新登录。", "Session expired. Sign in again.");
      case "LOGIN_EXPIRED":
        return t("授权已过期，请重新登录。", "Authorization expired. Sign in again.");
      case "RATE_LIMITED":
        return t("请求过于频繁，请稍后再试。", "Too many requests. Try again later.");
      case "REVOKE_FAILED":
        return t(
          "本机已退出，未能确认服务器已撤销设备。",
          "Signed out locally. Server revocation could not be confirmed.",
        );
      case "REMOVE_FAILED":
        return t(
          "未能删除电脑，请刷新列表后重试。",
          "Could not delete this computer. Refresh the list and try again.",
        );
      case "REMOVE_UNCONFIRMED":
        return t(
          "暂时无法确认删除结果，请刷新电脑列表查看。",
          "Could not confirm the removal. Refresh the computer list to check.",
        );
      case "REMOVE_LOGIN_REQUIRED":
        return t(
          "请重新登录 DSH Remote 后再删除电脑。",
          "Sign in to DSH Remote again to delete this computer.",
        );
      case "GATEWAY_FAILED":
        return t(
          "本机未能连接 DSH Remote 网关，请刷新重试。",
          "This computer could not reach the DSH Remote gateway. Refresh to retry.",
        );
      case "HOST_REVOKED":
        return t(
          "本机已从 DSH Remote 账号移除。请退出后重新登录，以重新添加本机。",
          "This computer was removed from your DSH Remote account. Sign out and sign back in to add it again.",
        );
      case "HOST_LOGIN_REQUIRED":
        return t(
          "本机的 DSH Remote 授权已失效。请退出后重新登录。",
          "This computer’s DSH Remote authorization expired. Sign out and sign back in.",
        );
      case "HOST_ACCESS_DENIED":
        return t(
          "本机没有连接 DSH Remote 网关的权限，请检查服务器上的设备授权。",
          "This computer lacks gateway access. Check its device permissions on the DSH Remote server.",
        );
      case "CONNECTION_FAILED":
        return t(
          "无法连接服务器，请检查地址和网络。",
          "Check the server address and your connection.",
        );
      case "INVALID_MESSAGE":
        return t("服务器响应无效。", "Invalid server response.");
      default:
        return t("请求失败，请重试。", "Request failed. Try again.");
    }
  }

  cleanup(() => {
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    resetForm();
  });
  void status();
  return {
    t,
    state,
    expanded,
    editing,
    draft,
    email,
    password,
    visible,
    code,
    failed,
    opening,
    signedIn,
    busy,
    needsCode,
    server,
    locked,
    canSubmit,
    status,
    discover,
    cancel,
    toggle,
    editServer,
    applyServer,
    submit,
    oauth,
    openBrowser,
    copyLoginLink,
    copyResult,
    message,
    remove,
    connect: props.onConnect,
    disconnect: props.onDisconnect,
    connected: (host: RemoteAccountHost) =>
      !!props.onDisconnect &&
      store.runtime().connected &&
      store.pairedComputers().some((c) => c.id === "remote-" + host.deviceId && c.connected),
    connecting: () => !!props.connecting?.(),
    refresh: () => {
      if (signedIn() && !busy()) void run("remote/accountRefresh", {});
    },
    logout: () => {
      if (signedIn() && !busy()) void run("remote/accountLogout", {});
    },
  };
}
