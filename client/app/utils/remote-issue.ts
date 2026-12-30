import type { PairedComputer } from "../../shared/domain-types";

export function computerSubtitle(
  computer: PairedComputer,
  connected: boolean,
  t: (zh: string, en: string) => string,
) {
  const address = computer.addresses[0];
  if (computer.id.startsWith("remote-"))
    return connected ? t("已连接 · DSH Remote", "Connected · DSH Remote") : "DSH Remote";
  if (address && address.startsWith("iroh://")) {
    const id = address.slice(7, 71);
    const shortId = id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
    return connected ? t("已连接 · iroh P2P", "Connected · iroh P2P") : `iroh · ${shortId}`;
  }
  if (address && /^(wss|tcp):\/\//.test(address)) {
    return connected
      ? t("已连接 · 加密隧道", "Connected · Encrypted tunnel")
      : t("隧道 · ", "Tunnel · ") + new URL(address).host;
  }
  return connected
    ? t("已连接 · 加密直连", "Connected · Encrypted")
    : (address ?? t("离线", "Offline"));
}

// Gateway failures can include credentials, addresses and raw OS diagnostics.
// Keep those out of the foreground UI, and never spin on an invalid pairing.
export function remoteIssue(error: string) {
  if (error.includes("gateway/account-required")) return "account";
  if (error.includes("gateway/identity-changed")) return "pairing";
  if (/gateway\/approval-required/i.test(error)) return "approval";
  if (/gateway\/(?:sessions-unavailable|version)|remote dsh not installed/i.test(error))
    return "unsupported";
  if (
    /gateway\/(?:unknown|expired|device-auth|access-denied|session-login-failed|missing-launch-token)|unauthorized|revoked|forbidden|\b(?:401|403)\b|unexpected remote computer|saved device unavailable|paired computer not found|no addresses provided|invalid (?:key|address)|key mismatch/i.test(
      error,
    )
  )
    return "pairing";
  return "network";
}

export function remoteAdvice(
  issue: ReturnType<typeof remoteIssue>,
  t: (zh: string, en: string) => string,
) {
  switch (issue) {
    case "account":
      return t(
        "请在「远程」中登录同一 DSH Remote 账号并重新选择电脑。",
        "Sign in to the same DSH Remote account and select your computer again.",
      );
    case "approval":
      return t(
        "请在电脑的「设备」页为这台手机授权会话，然后重试。",
        "On your computer, open Devices and allow sessions for this phone, then retry.",
      );
    case "unsupported":
      return t(
        "电脑暂不支持会话连接，请检查桌面端版本和会话设置。",
        "Session access is unavailable. Check the desktop version and session settings.",
      );
    case "pairing":
      return t(
        "无法验证这台电脑。请在设备列表中检查配对。",
        "Could not verify this computer. Check its pairing in Devices.",
      );
    case "network":
      return t(
        "暂时连不上电脑，请检查网络和电脑的连接服务。",
        "Could not reach the computer. Check the network and the connection service on your computer.",
      );
  }
}
