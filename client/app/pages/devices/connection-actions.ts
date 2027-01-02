import { cleanup, linkedSignal, platform, signal } from "nsh";
import type { RemoteAccountHost } from "../../../shared/contracts/remote-account";
import type { PairedComputer, RemoteHost } from "../../../shared/domain-types";
import { remoteAdvice, remoteIssue } from "../../utils/remote-issue";
import { actionError } from "../../ui/action-error";
import type { MobileConnection } from "../../utils/mobile-connection";
import { type PageProps, translator } from "../layout";
import type { ConnectionMethod } from "./connection-layout";
import { parsePairLink } from "./gateway";
import { lanEndpoint, matchesEndpoint, parseDirectAddress } from "./lan";
import { PairScanner } from "./pair-scan-page";

export type MobileDeviceProps = PageProps & {
  mobileConnection?: MobileConnection;
  onboarding?: boolean;
  onRunLocal?: () => void;
};
export type ConnectionActions = ReturnType<typeof connectionActions>;

export function connectionActions(p: MobileDeviceProps) {
  const { store, mobileConnection: connection } = p;
  const t = translator(store);
  const method = signal<ConnectionMethod>("scan");
  const manual = signal(false);
  const pairedOpen = signal(false);
  const signedIn = signal(false);
  const scanning = signal(false);
  const scanner = PairScanner();
  const busy = () => scanning() || !!connection?.busy();
  const lanHosts = () => store.remoteHosts().filter((host) => host.kind === "lan");
  const endpoint = signal("");
  const address = signal("");
  const link = signal("");
  // A pairing URL is a secret: never copy a draft between Scan and a LAN target.
  const targetLink = signal("");
  const pairDraft = () => (p.onboarding && endpoint() ? targetLink : link);
  const addressError = signal("");
  const linkError = signal("");
  const scanError = signal("");
  const hint = signal("");
  const relayAuth = linkedSignal<{
    url: string;
    rejected: boolean;
    retry: (token: string) => void;
  } | null>(() => {
    store.deviceScope?.();
    return null;
  });
  const paired = () =>
    store
      .pairedComputers()
      .filter((c) => !endpoint() || c.addresses.some((a) => matchesEndpoint(a, endpoint())));
  const computers = () =>
    store.runtime().connected ? paired() : paired().map((c) => ({ ...c, connected: false }));
  let disposed = false;
  cleanup(() => {
    disposed = true;
    if (scanning()) scanner?.cancel();
  });

  function resetTarget(target: string) {
    relayAuth.set(null);
    if (target !== endpoint()) targetLink.set("");
    endpoint.set(target);
    pairedOpen.set(!!target);
    manual.set(!!target);
    linkError.set("");
    addressError.set("");
    scanError.set("");
    hint.set("");
    if (!p.onboarding) link.set("");
  }
  function choose(next: ConnectionMethod) {
    if (busy()) return;
    resetTarget("");
    signedIn.set(false);
    method.set(next);
  }
  function selectAddress(target: string) {
    if (busy()) return;
    address.set(target);
    resetTarget(target);
  }
  function continueLan() {
    if (busy()) return;
    const direct = parseDirectAddress(p.onboarding ? address() : link());
    if (!direct) {
      addressError.set(t("请输入主机地址", "Enter a host address"));
      return;
    }
    const target = lanEndpoint(direct.host, direct.port);
    if (
      !lanHosts().some((h) => lanEndpoint(h.address, h.port) === target) &&
      !store.pairedComputers().some((c) => c.addresses.some((a) => matchesEndpoint(a, target)))
    ) {
      const saved = store.call<RemoteHost>("remote/save", {
        name: direct.host,
        kind: "lan",
        address: direct.host,
        port: direct.port,
        username: null,
        fingerprint: null,
        hasDsh: false,
      });
      if (!saved) {
        const message = t("保存主机地址失败，请重试。", "Could not save host address. Try again.");
        if (p.onboarding) addressError.set(message);
        else actionError("save-host", message, t);
        return;
      }
      store.refreshBootstrap();
      store.showNotice(t("已保存桌面端地址", "Desktop host saved"), target, "success");
    }
    resetTarget(target);
  }

  function showSessionIssue(message: string) {
    if (
      !/gateway\/(approval-required|sessions-unavailable|device-auth|desktop-|invalid-status|start-failed|missing-launch-token|session-login-failed)/.test(
        message,
      )
    )
      return false;
    pairDraft().set("");
    linkError.set("");
    scanError.set("");
    pairedOpen.set(true);
    manual.set(false);
    hint.set(
      message.includes("approval-required")
        ? t(
            "已配对。请在电脑「设备」中为这台手机点「授权会话」，然后点「连接」。",
            "Paired. In Devices on your computer, allow sessions for this phone, then tap Connect.",
          )
        : message.includes("sessions-unavailable")
          ? t(
              "已配对。此桌面网关未提供会话访问，无需再次扫码。",
              "Paired. This gateway does not offer session access. No need to pair again.",
            )
          : t(
              "已配对，但会话连接失败。请从已配对的电脑重试。",
              "Paired, but the session failed. Retry from Paired computers.",
            ),
    );
    return true;
  }

  async function pair(raw: string, scanned: boolean, relayToken?: string) {
    if (disposed || busy()) return;
    const error = scanned ? scanError : linkError;
    error.set("");
    hint.set("");
    const parsed = parsePairLink(raw);
    if (!parsed) {
      if (scanned)
        error.set(t("不是有效的配对码，请重新扫码。", "Not a valid pairing code. Scan again."));
      else if (p.onboarding || endpoint())
        error.set(t("请输入有效的配对链接", "Enter a valid pairing link"));
      else if (parseDirectAddress(raw)) continueLan();
      else
        error.set(
          t(
            "请输入有效的配对链接（dnsh://pair?...）或主机地址（如 192.168.5.8:61868）",
            "Enter a valid pairing link (dnsh://pair?...) or host address (e.g. 192.168.5.8:61868)",
          ),
        );
      return;
    }
    if (!connection) return;
    const args = new URL(raw).searchParams;
    const addresses = args.get("a")?.split(",") ?? [];
    if (endpoint() && !addresses.some((a) => matchesEndpoint(a, endpoint()))) {
      error.set(
        t(
          "配对链接与所选地址不符，请检查电脑和端口。",
          "The pairing link does not match the selected host and port.",
        ),
      );
      return;
    }
    const origin = store.deviceScope?.();
    const result = await connection.pairComputer(raw, relayToken);
    if (disposed || (!result.ok && origin !== store.deviceScope?.())) return;
    if (result.ok) {
      store.showNotice(
        t("配对成功", "Paired"),
        t(`已连接到「${result.computer.name}」`, `Connected to “${result.computer.name}”`),
        "success",
      );
      pairDraft().set("");
      p.navigate("chats");
      return;
    }
    if (parsed.relay && remoteIssue(result.error) === "relay-auth") {
      relayAuth.set({
        url: parsed.relay,
        rejected: !!relayToken,
        retry: (token) => pair(raw, scanned, token),
      });
      return;
    }
    store.refreshBootstrap();
    if (paired().some((c) => c.publicKey === args.get("k"))) {
      pairedOpen.set(true);
      if (showSessionIssue(result.error)) return;
    }
    // Native failures can contain the pairing secret. Don't echo the URL.
    const hasLanRoute = addresses.length > 0 || args.get("i")?.includes(":");
    const code = result.error.split(":", 1)[0];
    if (code === "gateway/expired") {
      error.set(
        t(
          "配对码已失效，请在电脑上换一个。",
          "Pairing code expired. Get a new one on the computer.",
        ),
      );
    } else if (code === "gateway/version") {
      error.set(remoteAdvice("version", t));
    } else if (["gateway/bad-link", "gateway/tunnel-address", "gateway/unknown"].includes(code)) {
      error.set(
        t(
          "无法验证配对信息，请检查两端版本并重新扫码。",
          "Could not verify pairing. Check both app versions and scan a new code.",
        ),
      );
    } else if (
      platform.os === "ios" &&
      hasLanRoute &&
      ["gateway/timeout", "gateway/tcp-unreachable", "gateway/tunnel-unreachable"].includes(code)
    ) {
      error.set(
        t(
          "无法连接电脑。请检查网络，并在「设置 → 隐私与安全性 → 本地网络」中允许 DSH NSH 访问后重试。",
          "Could not reach the computer. Check your network and allow DSH NSH in Settings → Privacy & Security → Local Network, then retry.",
        ),
      );
    } else if (parsed.tunnel?.startsWith("iroh://")) {
      error.set(
        t(
          "iroh 配对失败，请检查两端网络和电脑上的 iroh 状态后重试。",
          "iroh pairing failed. Check both networks and the computer’s iroh status, then retry.",
        ),
      );
    } else if (parsed.tunnel) {
      error.set(
        t(
          "隧道连接失败，请确认电脑上的隧道已开启并重新扫码。",
          "Tunnel connection failed. Check the tunnel on your computer and scan again.",
        ),
      );
    } else {
      error.set(
        t(
          "配对失败。请检查电脑网络和配对链接是否过期。",
          "Pairing failed. Check the connection and use a current pairing link.",
        ),
      );
    }
  }
  function submit() {
    const raw = pairDraft()().trim();
    if (raw) return pair(raw, false);
  }
  async function scan() {
    if (busy() || disposed || manual()) return;
    if (!scanner) return;
    scanning.set(true);
    scanError.set("");
    const code = await scanner.open(t);
    if (disposed) return;
    scanning.set(false);
    if (busy() || code.status === "cancelled") return;
    if (code.status === "ok") return pair(code.value.trim(), true);
    hint.set("");
    scanError.set(
      code.status === "denied"
        ? t("请允许使用相机，或使用配对链接。", "Allow camera access or use a pairing link.")
        : code.status === "unavailable"
          ? t("相机不可用，请使用配对链接。", "Camera unavailable. Use a pairing link.")
          : t("扫码失败，请重试或使用配对链接。", "Scan failed. Try again or use a pairing link."),
    );
  }
  async function connect(c: PairedComputer | RemoteAccountHost, relayToken?: string) {
    if (disposed || busy()) return;
    hint.set("");
    const origin = store.deviceScope?.();
    const result =
      "deviceId" in c
        ? await connection?.connectComputer("remote-" + c.deviceId, c)
        : await connection?.connectComputer(
            c.id,
            undefined,
            relayToken && c.relayUrl ? { relayUrl: c.relayUrl, relayToken } : undefined,
          );
    if (!result || disposed || (!result.ok && origin !== store.deviceScope?.())) return;
    if (result.ok) {
      store.showNotice(t("已连接", "Connected"), c.name, "success");
      p.navigate("chats");
    } else if ("deviceId" in c) {
      return result.error;
    } else if (c.relayUrl && remoteIssue(result.error) === "relay-auth") {
      relayAuth.set({
        url: c.relayUrl,
        rejected: !!relayToken,
        retry: (token) => connect(c, token),
      });
    } else if (!showSessionIssue(result.error)) {
      actionError("connect", remoteAdvice(remoteIssue(result.error), t), t);
    }
  }
  function disconnect() {
    if (!connection?.disconnectComputer()) {
      actionError("disconnect", t("无法断开连接，请重试。", "Could not disconnect. Try again."), t);
      return false;
    }
    store.showNotice(
      t("已断开连接", "Disconnected"),
      t("已断开与桌面端的连接", "Disconnected from desktop"),
      "info",
    );
    return true;
  }
  function forget(c: PairedComputer) {
    if (!connection?.forgetComputer(c.id))
      actionError("forget", t("无法移除设备", "Could not remove device"), t);
    else hint.set("");
  }
  return {
    store,
    t,
    method,
    choose,
    manual,
    pairedOpen,
    computers,
    signedIn,
    link,
    pairDraft,
    linkError,
    scanError,
    relayAuth,
    hint,
    busy,
    scan,
    submit,
    lanHosts,
    endpoint,
    address,
    addressError,
    continueLan,
    selectAddress,
    connect,
    disconnect,
    forget,
  };
}
