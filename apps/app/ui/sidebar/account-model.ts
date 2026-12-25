import type { AccountView, ProfileResult, SignInAttempt } from "../../../../shared/contracts/account";
import type { Translate } from "./workspace-tree";

export function accountAvailable(session: string | null, sessionBackend: string, defaultBackend: string) {
  return (session ? sessionBackend : defaultBackend) === "dsh";
}

export function activeAttempt(view: AccountView | null): SignInAttempt | null {
  if (!view || view.status !== "signed-out" || !view.attempt) return null;
  switch (view.attempt.phase) {
    case "initializing": case "waiting-browser": case "exchanging": case "committing":
      return view.attempt;
    default: return null;
  }
}

export function profileName(profile: ProfileResult) {
  return profile?.status === "ready" ? profile.value.name || profile.value.contact : null;
}

export function authorizationUrl(attempt: SignInAttempt | null, theme: string, now: number) {
  if (attempt?.phase !== "waiting-browser" || !attempt.authorizeUrl ||
      (attempt.expiresAt != null && attempt.expiresAt <= now)) return null;
  try {
    const url = new URL(attempt.authorizeUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.pathname !== "/dsh/authorize") return null;
    url.searchParams.set("theme", theme);
    return url.href;
  } catch { return null; }
}

export function signInError(attempt: SignInAttempt | null, t: Translate) {
  if (attempt?.phase === "expired" || attempt?.errorCode === "expired") return t("授权已过期，请重新登录。", "Authorization expired. Sign in again.");
  switch (attempt?.errorCode) {
    case "storage": return t("无法读取或保存本机登录凭据。", "Could not access local credential storage.");
    case "network": case "no-response": return t("无法连接 DeepSeek，请检查网络后重试。", "Could not reach DeepSeek. Check your network and retry.");
    default: return t("未完成授权，请重新登录。", "Authorization did not complete. Sign in again.");
  }
}
