import { Canvas, cleanup, Clipboard, computed, effect, signal, Text, View } from "nsh";
import { Appear, Button, colors, Icon, mono, Spinner } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { GatewayDevice, GatewayState } from "../../../shared/contracts/gateway";
import { Tool } from "../../features/sessions/controls";
import { translator } from "../layout";
import { Caption, DeviceAction, DeviceGlyph, Heading, pane } from "./parts";

export interface GatewayPairProps {
  store: DshStore;
  gateway: () => GatewayState | null;
  arrived: () => GatewayDevice | null;
  unavailable: () => boolean;
  renew: () => void;
  start?: () => void;
  starting?: () => boolean;
  signedIn?: () => boolean;
  narrow?: () => boolean;
  failure?: () => string;
  pairFailed?: () => boolean;
}

/** One native drawing. Rounding adjacent edges together prevents seams between modules. */
export function PairMatrix(p: { rows: string[]; label: string; expired?: boolean }) {
  return <Canvas testID="devices-pair-qr" accessibilityLabel={p.label}
    style={{ width: "100%", height: "100%", opacity: p.expired ? 0.18 : 1, pointerEvents: "none" }}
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
          if (row[x] !== "1") { x++; continue; }
          const start = x;
          while (row[x] === "1") x++;
          cx.fillRect(edge(start), edge(y), edge(x) - edge(start), edge(y + 1) - edge(y));
        }
      }
    }} />;
}

function LinkField(p: { store: DshStore; link: () => string; live: () => boolean }) {
  const t = translator(p.store);
  const copied = signal("");
  const preview = computed(() => {
    const key = URL.parse(p.link())?.searchParams.get("k") ?? "";
    return `dshgo://pair?v=1&k=${key.slice(0, 7)}…`;
  });
  let timer: number | undefined;
  let mounted = true;
  cleanup(() => { mounted = false; clearTimeout(timer); });
  const copy = async () => {
    const link = p.link();
    if (!link || !p.live()) return;
    const result = await Clipboard.writeText(link).catch(() => "failed");
    if (!mounted || link !== p.link() || !p.live()) return;
    if (result === "failed") {
      p.store.showNotice(t("复制失败", "Copy failed"), t("无法写入剪贴板。", "Clipboard access failed."), "error");
      return;
    }
    copied.set(result);
    clearTimeout(timer);
    timer = setTimeout(() => copied.set(""), 2000);
  };
  return <View testID="devices-pair-link" style={{ flexDirection: "row", alignItems: "center", height: 36, gap: 5,
    paddingLeft: 12, paddingRight: 4, backgroundColor: colors.inset, borderRadius: 10, borderWidth: 0.5, borderColor: colors.line }}>
    <Text style={{ flex: 1, minWidth: 0, fontFamily: mono, fontSize: 12, numberOfLines: 1, color: colors.muted }}>
      {preview()}
    </Text>
    <If when={copied()} else={<Tool name="copy" label={t("复制链接", "Copy link")} testID="devices-pair-copy" onPress={copy} />}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6 }}>
        <If when={copied() === "written"}><Icon name="check" size={14} tint={colors.text} /></If>
        <Caption text={copied() === "written" ? t("已复制", "Copied") : t("已请求复制", "Copy requested")} />
      </View>
    </If>
  </View>;
}

export function GatewayPairCard(p: GatewayPairProps) {
  const t = translator(p.store);
  const now = signal(Date.now());
  const pairing = () => p.gateway()?.pairing;
  const link = () => pairing()?.link ?? "";
  const expires = computed(() => pairing()?.expires ?? 0);
  const live = () => !p.arrived() && !!link() && expires() > now();
  const matrix = computed(() => pairing()?.qrRows);
  const validRows = computed(() => {
    const rows = matrix();
    return !!rows?.length && rows.every(row => row.length === rows.length && /^[01]+$/.test(row));
  });
  const seconds = () => Math.max(0, Math.floor((expires() - now()) / 1000));
  const clock = () => `${Math.floor(seconds() / 60)}:${String(seconds() % 60).padStart(2, "0")}`;
  const renewalFailed = () => !!p.pairFailed?.() && !p.unavailable();
  const relay = () => p.gateway()?.relay;
  const viaRelay = () => !!(relay()?.enabled && relay()?.url);
  const startError = () => {
    switch (p.failure?.()) {
      case "gateway/node-required": return t("需要 Node.js 22 或更高版本，请安装后重试。", "Install Node.js 22 or later and try again.");
      case "gateway/disabled": return t("本机配置已禁用配对网关。", "Pairing is disabled by local configuration.");
      case "gateway/external": return t("请先启动配置的外部网关。", "Start the configured external gateway first.");
      case "gateway/busy": return t("配对网关实例正被占用，请稍后重试。", "The gateway is busy. Retry later.");
      case "gateway/start-failed": return t("本机配对网关启动失败。", "Failed to start the local pairing gateway.");
      default: return "";
    }
  };
  const scope = () => viaRelay() ? t("已附带自建中继 · 支持跨网连接", "Includes your relay for cross-network connections")
    : p.signedIn?.() ? t("二维码仅限局域网 · 已登录 DSH Remote，可查看同账号主机", "Local QR code · View your computers in DSH Remote")
    : relay() ? t(`当前二维码仅限局域网 · 开启${p.narrow?.() ? "下方" : "右侧"}「自建中继」即可跨网`,
      "Local network only · Enable a self-hosted relay for other networks.")
    : t("当前二维码仅限局域网 · 请将手机和电脑连到同一网络", "Connect your phone and computer to the same network.");
  effect(() => {
    const until = expires();
    if (!until || p.arrived()) return;
    now.set(Date.now());
    if (until <= Date.now()) return;
    const tick = setInterval(() => {
      const time = Date.now();
      now.set(time);
      if (time >= until) clearInterval(tick);
    }, 1000);
    cleanup(() => clearInterval(tick));
  });
  return <View testID="devices-pair-pane" style={{ ...pane(), paddingHorizontal: 22, paddingTop: 20, paddingBottom: 22 }}>
    <Heading text={t("连接手机", "Connect a phone")} />
    <View style={{ marginTop: 2, marginBottom: 18 }}>
      <Caption text={p.unavailable() ? t("配对网关未连接", "Pairing gateway unavailable") : t("用手机版 DSH Nsh 扫一扫", "Scan with DSH Nsh on your phone")} />
    </View>
    <View style={{ width: "100%", minHeight: p.unavailable() ? 260 : undefined, aspectRatio: p.unavailable() ? undefined : 1, backgroundColor: validRows() && !p.arrived() ? "#ffffff" : colors.inset,
      borderRadius: 20, borderCurve: "continuous", borderColor: colors.line, borderWidth: 0.5, overflow: "hidden", justifyContent: "center", alignItems: "center" }}>
      <If when={p.arrived()}>
        <Appear><View testID="devices-arrived" style={{ alignItems: "center", maxWidth: "100%", paddingHorizontal: 16 }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.inset, alignItems: "center", justifyContent: "center" }}>
            <If when={p.arrived()?.computer} else={<Icon name="mobile" tint={colors.text} size={26} />}><DeviceGlyph name="laptop" size={26} tint={colors.text} /></If>
          </View>
          <Text style={{ marginTop: 14, fontSize: 16, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>{p.arrived()?.name ?? ""}</Text>
          <View style={{ marginTop: 6, flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name="check" size={14} tint={colors.accent} />
            <Text style={{ fontSize: 12, color: colors.accent }}>{t("已配对", "Paired")}</Text>
          </View>
        </View></Appear>
      </If>
      <If when={!p.arrived() && validRows() && link()}>
        <PairMatrix rows={matrix()!} label={t("连接手机", "Connect a phone")} expired={!live()} />
      </If>
      <If when={p.unavailable()}>
        <View testID="devices-gateway-unavailable" style={{ alignItems: "center", padding: 16, gap: 12 }}>
          <DeviceGlyph name="lan" size={25} />
          <Caption center text={t("仅在可信局域网启用。配对后，需在「已配对的设备」中单独授权会话。", "Use a trusted LAN. After pairing, allow session access separately under Paired devices.")} />
          <If when={p.start}><View testID="devices-gateway-start"><Button label={t("在本机启用配对", "Enable pairing here")} busy={p.starting?.()} onPress={() => p.start?.()} /></View></If>
          <If when={startError()}><Caption center error text={startError()} /></If>
        </View>
      </If>
      <If when={!p.unavailable() && !p.gateway()}><Spinner size={18} tint={colors.muted} /></If>
      <If when={p.gateway() && !p.arrived() && (!validRows() || !link())}>
        <View style={{ gap: 10, alignItems: "center" }}>
          <Icon name="clock" tint={colors.muted} size={24} />
          <Caption center text={renewalFailed() ? t("无法生成配对码", "Could not create a pairing code") : live() ? t("二维码不可用，请复制链接", "QR unavailable. Copy the link instead.") : t("已失效", "Expired")} />
        </View>
      </If>
    </View>
    <If when={p.gateway()}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: p.arrived() ? "center" : "space-between", marginTop: 14, height: 28 }}>
        <If when={!p.arrived()}>
          <Text testID="devices-pair-time" style={{ fontSize: 12, color: colors.muted, fontVariant: "tabular-nums" }}>
            {live() ? t(`${clock()} 后失效`, `Expires in ${clock()}`) : renewalFailed() ? "" : t("已失效", "Expired")}
          </Text>
        </If>
        <DeviceAction testID="devices-pair-renew" label={p.arrived() ? t("再连一台", "Connect another") : t("换一个", "New code")} onPress={p.renew} />
      </View>
      <View style={{ marginTop: 6, height: 36 }}>
        <If when={live()}><LinkField store={p.store} link={link} live={() => live() && expires() > Date.now()} /></If>
      </View>
      <If when={renewalFailed() && (pairing() || p.arrived())}><Caption error text={t("未能更新配对码，请重试。", "Could not renew the pairing code. Try again.")} /></If>
      <View testID="devices-pair-scope" style={{ flexDirection: "row", paddingHorizontal: 10, paddingVertical: 8, gap: 7,
        marginTop: 12, borderRadius: 14, borderWidth: 0.5, borderColor: colors.line, backgroundColor: colors.inset }}>
        <View style={{ paddingTop: 1.5 }}><DeviceGlyph name={viaRelay() ? "relay" : "lan"} size={13.5} /></View>
        <View style={{ flex: 1 }}><Caption text={scope()} /></View>
      </View>
    </If>
  </View>;
}
