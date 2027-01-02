import { Clipboard, signal, View } from "nsh";
import { Input } from "nsh/base";
import { Button, colors, inputLook, Meter, Spinner } from "../../../components/gallery-ui";
import type { DshStore } from "../../../shared/app-store";
import type { GatewayTunnel, TunnelMode } from "../../../shared/contracts/gateway";
import { translator } from "../layout";
import { type GatewayController, normalizedTunnelUrl, tunnelFor } from "./gateway";
import { Caption, Heading } from "./parts";

export type PairMode = "local" | TunnelMode;

type Props = {
  store: DshStore;
  controller: GatewayController;
  mode: () => PairMode;
  now: () => number;
  useIroh: () => void;
};

function failureMessage(
  code: GatewayTunnel["error"],
  mode: PairMode,
  t: ReturnType<typeof translator>,
) {
  if (mode === "iroh") {
    if (code === "disconnected")
      return t(
        "iroh 连接已断开，请重新开启并扫码。",
        "iroh disconnected. Restart it and scan the new code.",
      );
    return t(
      "无法建立 iroh 连接，请检查网络后重试。",
      "Could not start iroh. Check your network and retry.",
    );
  }
  switch (code) {
    case "download":
      return t("下载失败，请检查网络后重试。", "Download failed. Check your network and retry.");
    case "verify":
      return t(
        "校验或安装失败，请重新下载。",
        "Verification or installation failed. Download again.",
      );
    case "unsupported":
      return t(
        "请安装 cloudflared 或使用自定义隧道。",
        "Install cloudflared or use a custom tunnel.",
      );
    case "bind":
      return t(
        "本机转发端口被占用，请释放端口后重试。",
        "The local port is in use. Free it and retry.",
      );
    case "disconnected":
      return t(
        "隧道已断开，请重启隧道并重新扫码。",
        "Tunnel disconnected. Restart it and scan the new code.",
      );
    case "rate-limit":
      return t(
        "Cloudflare 暂时限制新建隧道（429）。可改用 iroh 跨网连接。",
        "Cloudflare is limiting new tunnels (429). Use iroh to connect across networks.",
      );
    default:
      return t(
        "无法建立隧道，请检查网络后重试。",
        "Could not open the tunnel. Check your network and retry.",
      );
  }
}

export function TunnelSetup(p: Props) {
  const t = translator(p.store);
  const { gateway, configureTunnel, tunnelBusy, tunnelFailed } = p.controller;
  const tunnel = () => tunnelFor(gateway(), p.mode());
  const legacyBusy = () => {
    const state = gateway();
    const active = state?.tunnel;
    return (
      !state?.tunnels &&
      active &&
      active.mode !== p.mode() &&
      active.status !== "off" &&
      active.status !== "error"
    );
  };
  const iroh = () => p.mode() === "iroh";
  const custom = () => p.mode() === "custom";
  const address = signal(tunnelFor(gateway(), "custom")?.customUrl ?? "");
  const invalid = signal(false);
  const phase = () => tunnel()?.status;
  const pending = () =>
    phase() === "starting" || phase() === "downloading" || phase() === "verifying";
  const failed = () => phase() === "error" && tunnel()?.mode === p.mode();
  const limited = () => p.mode() === "quick" && failed() && tunnel()?.error === "rate-limit";
  const retryIn = () =>
    limited() ? Math.max(0, Math.ceil(((tunnel()?.retryAt ?? 0) - p.now()) / 1000)) : 0;
  const tcp = () => /^tcp:\/\//i.test(address().trim());
  const origin = () => (tcp() ? "tcp" : "http") + "://127.0.0.1:" + tunnel()?.localPort;
  const copy = async () => {
    const target = origin();
    const result = await Clipboard.writeText(target).catch(() => "failed");
    if (result === "failed") p.store.showNotice(t("复制失败", "Copy failed"), target, "error");
    else
      p.store.showNotice(
        t("本机地址", "Local address"),
        result === "written" ? t("已复制", "Copied") : t("已请求复制", "Copy requested"),
        "info",
      );
  };
  const start = () => {
    if (tunnelBusy(p.mode()) || !tunnel() || legacyBusy() || pending() || retryIn()) return;
    if (iroh()) return configureTunnel({ mode: "iroh" });
    if (!custom()) return configureTunnel({ mode: "quick" });
    const url = normalizedTunnelUrl(address());
    if (!url) {
      invalid.set(true);
      return;
    }
    configureTunnel({ mode: "custom", url });
  };
  const startLabel = () => {
    if (retryIn())
      return t("本机重试倒计时 " + retryIn() + " 秒", "Local retry in " + retryIn() + "s");
    if (failed()) return t("重试", "Retry");
    if (iroh()) return t("开启 iroh 连接", "Start iroh");
    if (custom()) return t("生成隧道二维码", "Create tunnel QR code");
    return tunnel()?.installed
      ? t("开启临时隧道", "Start quick tunnel")
      : t("下载并开启", "Download and start");
  };
  const pendingLabel = () => {
    if (phase() === "downloading") return t("正在下载 cloudflared", "Downloading cloudflared");
    if (phase() === "verifying") return t("正在校验文件…", "Verifying download…");
    if (tunnel()?.mode === "iroh" || iroh()) return t("正在建立 iroh 连接…", "Starting iroh…");
    return t("正在建立隧道…", "Opening tunnel…");
  };
  return (
    <View
      testID="devices-tunnel-setup"
      style={{ minHeight: 260, justifyContent: "center", gap: 14 }}
    >
      <If when={!tunnel()}>
        <Caption
          center
          text={t("当前网关不支持此连接方式。", "This gateway does not support this method.")}
        />
      </If>
      <If when={legacyBusy()}>
        <Caption
          center
          text={t(
            "当前网关仅支持一个隧道。请升级网关以同时使用多个通道。",
            "Update the gateway to use multiple tunnels at once.",
          )}
        />
      </If>
      <If
        when={pending()}
        else={
          <If when={tunnel() && !legacyBusy()}>
            <If when={iroh()}>
              <View style={{ gap: 8 }}>
                <Heading text="iroh P2P" />
                <Caption
                  text={t(
                    "手机和电脑可使用不同网络，通过公钥直连或中继自动切换，切网不断线。",
                    "Connect across networks by public key with automatic P2P hole-punching, relay fallback, and seamless network switching.",
                  )}
                />
                <Caption
                  text={t(
                    "内置 QUIC + TLS 1.3 端到端加密，无需下载额外组件。",
                    "Built-in QUIC + TLS 1.3 encryption with no extra downloads.",
                  )}
                />
              </View>
            </If>
            <If when={p.mode() === "quick"}>
              <View style={{ gap: 8 }}>
                <Heading text="Cloudflare Quick Tunnel" />
                <Caption
                  text={t(
                    "手机和电脑可以使用不同网络。关闭隧道或退出桌面端后，临时地址失效。",
                    "Connect from another network. The address expires when you stop the tunnel or quit the app.",
                  )}
                />
                <Caption
                  text={
                    tunnel()?.installed
                      ? t("已安装 cloudflared", "cloudflared installed")
                      : t(
                          "首次使用会从 GitHub 下载 cloudflared 并校验文件。",
                          "First use downloads cloudflared from GitHub and verifies it.",
                        )
                  }
                />
              </View>
            </If>
            <If when={custom()}>
              <View style={{ gap: 8 }}>
                <Heading text={t("隧道公网地址", "Public tunnel address")} />
                <Input
                  {...inputLook()}
                  testID="devices-tunnel-url"
                  accessibilityLabel={t("隧道公网地址", "Public tunnel address")}
                  autoCorrect={false}
                  autoCapitalize="none"
                  value={address()}
                  placeholder="https://desk.example.com"
                  onChange={({ value }) => {
                    address.set(value);
                    invalid.set(false);
                  }}
                  onSubmit={start}
                />
                <If when={invalid()}>
                  <Caption
                    error
                    text={t(
                      "请输入 HTTPS、WSS 或 tcp://主机:端口，地址中请勿包含账号或参数。",
                      "Use HTTPS, WSS or tcp://host:port without credentials or query parameters.",
                    )}
                  />
                </If>
                <Caption
                  text={
                    tcp()
                      ? t(
                          "将外部 TCP 端口转发到以下本机地址。",
                          "Forward the public TCP port to this address.",
                        )
                      : t(
                          "将 HTTPS / WSS 反向代理到下方地址，开启 WebSocket 转发。也可填 tcp://主机:端口。",
                          "Proxy HTTPS / WSS here with WebSocket support, or enter tcp://host:port.",
                        )
                  }
                />
                <Button
                  testID="devices-tunnel-origin"
                  label={origin()}
                  icon="copy"
                  variant="secondary"
                  onPress={copy}
                />
              </View>
            </If>
            <If when={failed()}>
              <Caption error text={failureMessage(tunnel()?.error, p.mode(), t)} />
            </If>
            <If when={limited()}>
              <Button
                testID="devices-tunnel-iroh"
                label={t("改用 iroh", "Use iroh")}
                onPress={p.useIroh}
              />
            </If>
            <Button
              testID="devices-tunnel-start"
              variant={limited() ? "secondary" : "primary"}
              disabled={retryIn() > 0}
              busy={tunnelBusy(p.mode())}
              label={startLabel()}
              onPress={start}
            />
          </If>
        }
      >
        <View style={{ alignItems: "center", gap: 12 }}>
          <Spinner size={18} tint={colors.muted} />
          <Heading text={pendingLabel()} />
        </View>
        <If when={phase() === "downloading" && tunnel()?.percent !== undefined}>
          <Meter value={(tunnel()?.percent ?? 0) / 100} />
          <Caption center text={String(tunnel()?.percent) + "%"} />
        </If>
        <Button
          testID="devices-tunnel-cancel"
          variant="secondary"
          label={t("取消", "Cancel")}
          disabled={tunnelBusy(p.mode())}
          onPress={() => {
            const target = p.mode();
            if (target !== "local") void configureTunnel({ mode: "stop", target });
          }}
        />
      </If>
      <If when={tunnelFailed(p.mode())}>
        <Caption
          error
          text={t(
            "无法应用隧道设置，请检查地址后重试。",
            "Could not apply tunnel settings. Check the address and retry.",
          )}
        />
      </If>
    </View>
  );
}
