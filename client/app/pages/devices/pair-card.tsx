import {
  Canvas,
  cleanup,
  Clipboard,
  computed,
  effect,
  linkedSignal,
  signal,
  Text,
  View,
} from "nsh";
import {
  Appear,
  Button,
  colors,
  Icon,
  mono,
  radius,
  Segmented,
  Spinner,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { TunnelMode } from "../../../shared/contracts/gateway";
import { formatIrohId, tunnelFor, type GatewayController } from "./gateway";
import { type PairMode, TunnelSetup } from "./tunnel";
import { Tool } from "../../features/sessions/controls";
import { translator } from "../layout";
import { Caption, DeviceAction, DeviceDialog, DeviceGlyph, Heading, pane } from "./parts";

export interface GatewayPairProps {
  store: DshStore;
  controller: GatewayController;
}

/** One native drawing. Rounding adjacent edges together prevents seams between modules. */
export function PairMatrix(p: { rows: string[]; label: string; expired?: boolean }) {
  return (
    <Canvas
      testID="devices-pair-qr"
      accessibilityLabel={p.label}
      style={{
        width: "100%",
        height: "100%",
        opacity: p.expired ? 0.18 : 1,
        pointerEvents: "none",
      }}
      draw={(cx, { width, height }) => {
        const rows = p.rows;
        const side = Math.min(width, height);
        const step = side / (rows.length + 8);
        const edge = (i: number) => Math.round((i + 4) * step);
        cx.fillStyle = "#ffffff";
        cx.fillRect(0, 0, width, height);
        cx.fillStyle = "#111111";
        for (let y = 0; y < rows.length; y++) {
          const row = rows[y];
          for (let x = 0; x < row.length;) {
            if (row[x] !== "1") {
              x++;
              continue;
            }
            const start = x;
            while (row[x] === "1") x++;
            cx.fillRect(edge(start), edge(y), edge(x) - edge(start), edge(y + 1) - edge(y));
          }
        }
      }}
    />
  );
}

function LinkField(p: { store: DshStore; link: () => string; live: () => boolean }) {
  const t = translator(p.store);
  const copyResult = signal<{ link: string; status: string } | null>(null);
  const copied = () => (copyResult()?.link === p.link() ? copyResult()?.status : undefined);
  const preview = computed(() => {
    const key = URL.parse(p.link())?.searchParams.get("k") ?? "";
    return `dnsh://pair?v=1&k=${key.slice(0, 7)}…`;
  });
  let timer: number | undefined;
  let mounted = true;
  cleanup(() => {
    mounted = false;
    clearTimeout(timer);
  });
  const copy = async () => {
    const link = p.link();
    if (!link || !p.live()) return;
    const result = await Clipboard.writeText(link).catch(() => "failed");
    if (!mounted || link !== p.link() || !p.live()) return;
    if (result === "failed") {
      p.store.showNotice(
        t("复制失败", "Copy failed"),
        t("无法写入剪贴板。", "Clipboard access failed."),
        "error",
      );
      return;
    }
    copyResult.set({ link, status: result });
    clearTimeout(timer);
    timer = setTimeout(() => copyResult.set(null), 2000);
  };
  return (
    <View
      testID="devices-pair-link"
      style={{
        flexDirection: "row",
        alignItems: "center",
        height: 36,
        gap: 5,
        paddingLeft: 12,
        paddingRight: 4,
        backgroundColor: colors.inset,
        borderRadius: 10,
        borderWidth: 0.5,
        borderColor: colors.line,
      }}
    >
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontFamily: mono,
          fontSize: 12,
          numberOfLines: 1,
          color: colors.muted,
        }}
      >
        {preview()}
      </Text>
      <If
        when={copied()}
        else={
          <Tool
            name="copy"
            label={t("复制链接", "Copy link")}
            testID="devices-pair-copy"
            onPress={copy}
          />
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6 }}>
          <If when={copied() === "written"}>
            <Icon name="check" size={14} tint={colors.text} />
          </If>
          <Caption
            text={
              copied() === "written" ? t("已复制", "Copied") : t("已请求复制", "Copy requested")
            }
          />
        </View>
      </If>
    </View>
  );
}

export function GatewayPairCard(p: GatewayPairProps) {
  const t = translator(p.store);
  const {
    gateway,
    arrived,
    unavailable,
    pairFailed,
    failure,
    start,
    starting,
    configureTunnel,
    tunnelBusy,
    tunnelFailed,
    renew,
  } = p.controller;
  const selected = signal<PairMode | null>(null);
  const stopping = signal<TunnelMode | null>(null);
  const mode = (): PairMode => {
    const current = gateway()?.tunnel;
    return selected() ?? (current && current.status !== "off" ? current.mode : "local");
  };
  const tunnel = () => tunnelFor(gateway(), mode());
  const local = () => mode() === "local";
  const setup = () => !!gateway() && !local() && tunnel()?.status !== "ready";
  const stop = () => {
    const target = stopping();
    stopping.set(null);
    if (target) void configureTunnel({ mode: "stop", target });
  };
  const pairing = () => (local() ? gateway()?.pairing : tunnel()?.pairing);
  const link = () => pairing()?.link ?? "";
  const expires = computed(() => pairing()?.expires ?? 0);
  const deadline = computed(() => tunnel()?.retryAt ?? expires());
  const now = linkedSignal(() => {
    deadline();
    arrived();
    setup();
    return Date.now();
  });
  const live = () => !arrived() && !!link() && expires() > now();
  const matrix = computed(() => pairing()?.qrRows);
  const validRows = computed(() => {
    const rows = matrix();
    return !!rows?.length && rows.every((row) => row.length === rows.length && /^[01]+$/.test(row));
  });
  const seconds = () => Math.max(0, Math.floor((expires() - now()) / 1000));
  const clock = () => `${Math.floor(seconds() / 60)}:${String(seconds() % 60).padStart(2, "0")}`;
  const renewalFailed = () => !unavailable() && (pairFailed() || tunnel()?.error === "pairing");
  const relay = () => gateway()?.relay;
  const viaRelay = () => !!(local() && relay()?.enabled && relay()?.url);
  const startError = () => {
    switch (failure()) {
      case "gateway/node-required":
        return t(
          "需要 Node.js 22 或更高版本，请安装后重试。",
          "Install Node.js 22 or later and try again.",
        );
      case "gateway/disabled":
        return t("本机配置已禁用配对网关。", "Pairing is disabled by local configuration.");
      case "gateway/external":
        return t("请先启动配置的外部网关。", "Start the configured external gateway first.");
      case "gateway/busy":
        return t("配对网关实例正被占用，请稍后重试。", "The gateway is busy. Retry later.");
      case "gateway/start-failed":
        return t("本机配对网关启动失败。", "Failed to start the local pairing gateway.");
      default:
        return "";
    }
  };
  const scope = () => {
    if (!local()) {
      const url = tunnel()?.url ?? "";
      if (mode() === "iroh" || url.startsWith("iroh://")) {
        return url
          ? `iroh · ${formatIrohId(url)}`
          : t("iroh · 自动 P2P / 中继", "iroh · Auto P2P / relay");
      }
      return url;
    }
    return viaRelay()
      ? t("已附带自建中继", "Includes your relay")
      : t("请将手机和电脑连接到同一网络", "Connect both devices to the same network.");
  };
  const activeIroh = () => (stopping() ?? mode()) === "iroh";
  const useIroh = () => {
    const channel = tunnelFor(gateway(), "iroh");
    selected.set("iroh");
    if (channel?.status === "off" || channel?.status === "error") {
      void configureTunnel({ mode: "iroh" });
    } else if (channel?.status === "ready" && (channel.pairing?.expires ?? 0) <= Date.now()) {
      void renew();
    }
  };
  effect(() => {
    const until = deadline();
    if (!until || (arrived() && !setup())) return;
    if (until <= Date.now()) return;
    const tick = setInterval(() => {
      const time = Date.now();
      now.set(time);
      if (time >= until) clearInterval(tick);
    }, 1000);
    cleanup(() => clearInterval(tick));
  });
  return (
    <View
      testID="devices-pair-pane"
      style={{ ...pane(), paddingHorizontal: 22, paddingTop: 20, paddingBottom: 22 }}
    >
      <Heading text={t("连接手机", "Connect a phone")} />
      <View style={{ marginTop: 2, marginBottom: 18 }}>
        <Caption
          text={
            unavailable()
              ? t("配对网关未连接", "Pairing gateway unavailable")
              : setup()
                ? t("跨网配对，无需登录", "Pair across networks without signing in")
                : t("用手机版 DSH NSH 扫一扫", "Scan with DSH NSH on your phone")
          }
        />
      </View>
      <View testID="devices-pair-method" style={{ marginBottom: 14 }}>
        <Segmented
          fill
          value={mode()}
          options={[
            { value: "local", label: t("局域网", "LAN") },
            { value: "iroh", label: "iroh" },
            { value: "quick", label: t("临时隧道", "Quick") },
            { value: "custom", label: t("自定义", "Custom") },
          ]}
          onChange={(next) => selected.set(next)}
        />
      </View>
      <If
        when={!setup()}
        else={
          <TunnelSetup
            store={p.store}
            controller={p.controller}
            mode={mode}
            now={now}
            useIroh={useIroh}
          />
        }
      >
        <View
          style={{
            width: "100%",
            minHeight: unavailable() ? 260 : undefined,
            aspectRatio: unavailable() ? undefined : 1,
            backgroundColor: validRows() && live() ? "#ffffff" : colors.inset,
            borderRadius: radius.inset,
            borderCurve: "continuous",
            borderColor: colors.line,
            borderWidth: 0.5,
            overflow: "hidden",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <If when={arrived()}>
            <Appear>
              <View
                testID="devices-arrived"
                style={{ alignItems: "center", maxWidth: "100%", paddingHorizontal: 16 }}
              >
                <View
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 28,
                    backgroundColor: colors.inset,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <If
                    when={arrived()?.computer}
                    else={<Icon name="mobile" tint={colors.text} size={26} />}
                  >
                    <DeviceGlyph name="laptop" size={26} tint={colors.text} />
                  </If>
                </View>
                <Text
                  style={{
                    marginTop: 14,
                    fontSize: 16,
                    fontWeight: "600",
                    color: colors.text,
                    numberOfLines: 1,
                  }}
                >
                  {arrived()?.name ?? ""}
                </Text>
                <View style={{ marginTop: 6, flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Icon name="check" size={14} tint={colors.accent} />
                  <Text style={{ fontSize: 12, color: colors.accent }}>
                    {t("已配对", "Paired")}
                  </Text>
                </View>
              </View>
            </Appear>
          </If>
          <If when={!arrived() && validRows() && live()}>
            <PairMatrix
              rows={matrix()!}
              label={t("连接手机", "Connect a phone")}
              expired={!live()}
            />
          </If>
          <If when={unavailable()}>
            <View
              testID="devices-gateway-unavailable"
              style={{ alignItems: "center", padding: 16, gap: 12 }}
            >
              <DeviceGlyph name="lan" size={25} />
              <Caption
                center
                text={
                  local()
                    ? t(
                        "仅在可信局域网启用。配对后，需在「已配对的设备」中单独授权会话。",
                        "Use a trusted LAN. After pairing, allow session access separately under Paired devices.",
                      )
                    : t(
                        "启用本机配对后即可设置跨网连接。配对后，需单独授权会话。",
                        "Enable pairing here to set up a remote connection. Allow session access separately after pairing.",
                      )
                }
              />
              <View testID="devices-gateway-start">
                <Button
                  label={t("在本机启用配对", "Enable pairing here")}
                  busy={starting()}
                  onPress={start}
                />
              </View>
              <If when={startError()}>
                <Caption center error text={startError()} />
              </If>
            </View>
          </If>
          <If when={!unavailable() && !gateway()}>
            <Spinner size={18} tint={colors.muted} />
          </If>
          <If when={gateway() && !arrived() && (!validRows() || !live())}>
            <View style={{ gap: 10, alignItems: "center" }}>
              <Icon name="clock" tint={colors.muted} size={24} />
              <Caption
                center
                text={
                  renewalFailed()
                    ? t("无法生成配对码", "Could not create a pairing code")
                    : live()
                      ? t("二维码不可用，请复制链接", "QR unavailable. Copy the link instead.")
                      : t("已失效", "Expired")
                }
              />
            </View>
          </If>
        </View>
        <If when={gateway()}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: arrived() ? "center" : "space-between",
              marginTop: 14,
              height: 28,
            }}
          >
            <If when={!arrived()}>
              <Text
                testID="devices-pair-time"
                style={{ fontSize: 12, color: colors.muted, fontVariant: "tabular-nums" }}
              >
                {live()
                  ? t(`${clock()} 后失效`, `Expires in ${clock()}`)
                  : renewalFailed()
                    ? ""
                    : t("已失效", "Expired")}
              </Text>
            </If>
            <DeviceAction
              testID="devices-pair-renew"
              label={arrived() ? t("再连一台", "Connect another") : t("换一个", "New code")}
              onPress={renew}
            />
          </View>
          <View style={{ marginTop: 6, height: 36 }}>
            <If when={live()}>
              <LinkField
                store={p.store}
                link={link}
                live={() => live() && expires() > Date.now()}
              />
            </If>
          </View>
          <If when={renewalFailed() && (pairing() || arrived())}>
            <Caption
              error
              text={t("未能更新配对码，请重试。", "Could not renew the pairing code. Try again.")}
            />
          </If>
          <View testID="devices-pair-scope" style={{ marginTop: 10, gap: 8 }}>
            <Caption center text={scope()} />
            <If when={!local()}>
              <Button
                variant="secondary"
                testID="devices-tunnel-stop"
                busy={tunnelBusy(mode())}
                label={activeIroh() ? t("关闭 iroh", "Stop iroh") : t("关闭隧道", "Stop tunnel")}
                onPress={() => stopping.set(tunnel()?.mode ?? null)}
              />
              <If when={tunnelFailed(mode())}>
                <Caption
                  error
                  text={t("请重试或检查网关状态。", "Retry or check the gateway status.")}
                />
              </If>
            </If>
          </View>
        </If>
      </If>
      <If when={stopping()}>
        <DeviceDialog
          alert
          title={
            activeIroh()
              ? t("关闭当前 iroh 连接？", "Stop iroh connection?")
              : t("关闭当前隧道？", "Stop the current tunnel?")
          }
          close={() => stopping.set(null)}
        >
          <Caption
            text={
              activeIroh()
                ? t(
                    "通过 iroh 连接的设备会断开，配对记录会保留。",
                    "Devices using iroh will disconnect and stay paired.",
                  )
                : t(
                    "通过此隧道连接的设备会断开，配对记录会保留。",
                    "Devices using this tunnel will disconnect and stay paired.",
                  )
            }
          />
          <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
            <Button
              testID="devices-tunnel-keep"
              variant="ghost"
              label={t("取消", "Cancel")}
              onPress={() => stopping.set(null)}
            />
            <Button
              testID="devices-tunnel-confirm"
              variant="danger"
              label={activeIroh() ? t("关闭 iroh", "Stop iroh") : t("关闭隧道", "Stop tunnel")}
              onPress={stop}
            />
          </View>
        </DeviceDialog>
      </If>
    </View>
  );
}
