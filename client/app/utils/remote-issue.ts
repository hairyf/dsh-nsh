import type { PairedComputer } from "../../shared/domain-types";

export function computerSubtitle(
  computer: PairedComputer,
  connected: boolean,
  t: (zh: string, en: string) => string,
) {
  const address = computer.addresses[0];
  if (computer.id.startsWith("remote-"))
    return connected ? t("已连接 · DSH Remote", "Connected · DSH Remote") : "DSH Remote";
  if (computer.relayUrl && !address)
    return connected
      ? t("已连接 · 加密中继", "Connected · Encrypted relay")
      : t("自建中继", "Relay");
  if (computer.relayUrl && connected) return t("已连接 · 已加密", "Connected · Encrypted");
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
  if (error.includes("gateway/link-unavailable")) return "link";
  if (error.includes("gateway/remote-version")) return "remote-version";
  if (error.includes("gateway/version")) return "version";
  if (error.includes("gateway/relay-auth")) return "relay-auth";
  if (error.includes("gateway/account-required")) return "account";
  if (error.includes("gateway/identity-changed")) return "pairing";
  if (/gateway\/approval-required/i.test(error)) return "approval";
  if (/gateway\/sessions-unavailable|remote dsh not installed/i.test(error)) return "unsupported";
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
    case "link":
      return t(
        "请在电脑上启用 dsh-nsh-link，并在 DSH Remote 的「第三方插件授权」中允许它连接。也可以扫描 Link 的配对码。",
        "Enable dsh-nsh-link on the computer and allow it under Third-party plugin access in DSH Remote. You can also scan the Link pairing code.",
      );
    case "remote-version":
      return t(
        "请将电脑上的 DSH Remote 更新到 0.7.0 或更高版本，或扫描 Link 的配对码。",
        "Update DSH Remote on the computer to 0.7.0 or later, or scan the Link pairing code.",
      );
    case "version":
      return t(
        "连接协议版本不兼容，请更新手机端和电脑上的 Link 或 NSH 后重试。",
        "Update the mobile app and Link or NSH on the computer to use compatible connection protocols.",
      );
    case "relay-auth":
      return t(
        "请在「设备」中连接这台电脑并输入中继访问令牌。",
        "Connect to this computer in Devices and enter the relay token.",
      );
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
