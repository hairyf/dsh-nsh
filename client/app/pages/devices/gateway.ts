import { batch, cleanup, signal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type {
  GatewayDevice,
  GatewayRpcMap,
  GatewayState,
  GatewayTunnel,
  TunnelCommand,
  TunnelMode,
} from "../../../shared/contracts/gateway";

export function tunnelFor(
  state: GatewayState | null,
  mode: TunnelMode | "local",
): GatewayTunnel | undefined {
  if (mode === "local") return;
  if (state?.tunnels) return state.tunnels[mode];
  const current = state?.tunnel;
  if (!current || current.mode === mode) return current;
  // Older hosts expose one channel and share its configuration across modes.
  const { localPort, customUrl, installed } = current;
  return { mode, localPort, customUrl, installed, status: "off" };
}

// A link only exists while this host has a live gateway. In particular, never
// substitute the embedded server URL or its bearer token for the one-time link.
export function observeGateway(store: DshStore) {
  const gateway = signal<GatewayState | null>(null);
  const arrived = signal<GatewayDevice | null>(null);
  const unavailable = signal(false);
  const starting = signal(false);
  const failure = signal("");
  const pairFailed = signal(false);
  const busyChannels = signal<Partial<Record<TunnelMode, boolean>>>({});
  const failedChannels = signal<Partial<Record<TunnelMode, boolean>>>({});
  const tunnelBusy = (mode: TunnelMode | "local") => mode !== "local" && !!busyChannels()[mode];
  const tunnelFailed = (mode: TunnelMode | "local") => mode !== "local" && !!failedChannels()[mode];
  let known: Set<string> | undefined;
  let requested = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function reset() {
    known = undefined;
    requested = false;
    arrived.set(null);
    pairFailed.set(false);
  }

  // Keep gateway snapshots in command order without blocking the UI thread.
  let queue = Promise.resolve(true);
  function run<K extends keyof GatewayRpcMap>(action: K, params: GatewayRpcMap[K][0]) {
    queue = queue.then(() => dispatch(action, params));
    return queue;
  }

  async function dispatch<K extends keyof GatewayRpcMap>(
    action: K,
    params: GatewayRpcMap[K][0],
  ): Promise<boolean> {
    if (disposed) return false;
    let next: GatewayState;
    try {
      next = await store.requestAsync<GatewayState>(action, params);
      if (disposed) return false;
      if (!next) throw new Error("gateway/unavailable");
    } catch (error) {
      if (disposed) return false;
      const reason = error instanceof Error ? error.message : String(error);
      // Only expose stable host error codes, never an echoed URL or token.
      failure.set(
        reason.match(/gateway\/[a-z-]+/)?.[0] ??
          (action === "remote/gatewayStart" ? "gateway/start-failed" : "gateway/error"),
      );
      if (action === "remote/gatewayPair") pairFailed.set(true);
      if (
        action === "remote/gatewayStatus" ||
        action === "remote/gatewayStart" ||
        failure() === "gateway/unavailable"
      ) {
        batch(() => {
          reset();
          gateway.set(null);
          unavailable.set(true);
        });
        clearTimeout(timer);
      }
      return false;
    }
    let ask = false;
    batch(() => {
      if (action !== "remote/gatewayStatus" || unavailable()) failure.set("");
      unavailable.set(false);
      const previous = gateway();
      if (previous?.id !== next.id) {
        reset();
        failedChannels.set({});
      }
      // The QR matrix is entirely determined by the encoded link. Do not
      // invalidate a native drawing when only presence or lastSeen changed.
      if (next.pairing && previous?.pairing?.link === next.pairing.link) {
        next = { ...next, pairing: { ...next.pairing, qrRows: previous.pairing.qrRows } };
      }
      const channels = next.tunnels ? Object.values(next.tunnels) : [next.tunnel];
      for (const channel of channels) {
        if (!channel?.pairing) continue;
        const prior = tunnelFor(previous, channel.mode)?.pairing;
        if (prior?.link === channel.pairing.link) channel.pairing.qrRows = prior.qrRows;
      }
      if (
        action === "remote/gatewayPair" ||
        (action === "remote/gatewayTunnel" && next.pairing && !previous?.pairing)
      ) {
        reset();
        requested = true;
      }
      if (arrived() && !next.devices.some((d) => d.id === arrived()?.id)) reset();
      const baseline = known;
      if (baseline && !arrived() && action !== "remote/gatewayJoin") {
        const fresh = next.devices.find((device) => !baseline.has(device.id));
        if (fresh) arrived.set(fresh);
      }
      if (next.pairing && next.pairing.expires > Date.now()) {
        if (!known || action === "remote/gatewayJoin" || action === "remote/gatewayForget") {
          known = new Set(next.devices.map((d) => d.id));
        }
        if (next.pairing.link !== previous?.pairing?.link) pairFailed.set(false);
        requested = true;
      } else {
        known = undefined;
        ask =
          !arrived() &&
          !requested &&
          (action === "remote/gatewayStatus" ||
            action === "remote/gatewayStart" ||
            action === "remote/gatewayForget");
      }
      gateway.set(next);
    });
    if (ask) void renew();
    return true;
  }

  function renew() {
    requested = true;
    return run("remote/gatewayPair", { renew: true });
  }

  function schedule() {
    clearTimeout(timer);
    const state = gateway();
    const channels = state?.tunnels ? Object.values(state.tunnels) : [state?.tunnel];
    const pending = channels.some(
      (channel) => channel && ["downloading", "verifying", "starting"].includes(channel.status),
    );
    if (!disposed && !unavailable()) timer = setTimeout(refresh, pending ? 350 : 3000);
  }

  async function configureTunnel(command: TunnelCommand) {
    const mode = command.mode === "stop" ? command.target : command.mode;
    if (disposed || tunnelBusy(mode)) return;
    busyChannels.update((current) => ({ ...current, [mode]: true }));
    failedChannels.update((current) => ({ ...current, [mode]: false }));
    clearTimeout(timer);
    const success = await run("remote/gatewayTunnel", command);
    if (disposed) return;
    failedChannels.update((current) => ({ ...current, [mode]: !success }));
    busyChannels.update((current) => ({ ...current, [mode]: false }));
    schedule();
  }

  async function refresh() {
    clearTimeout(timer);
    if (await run("remote/gatewayStatus", {})) schedule();
  }

  async function start() {
    if (!unavailable() || starting()) return;
    clearTimeout(timer);
    starting.set(true);
    if (await run("remote/gatewayStart", {})) schedule();
    if (!disposed) starting.set(false);
  }

  // Wait for the page's first frame, and stop querying as soon as it closes.
  timer = setTimeout(refresh, 0);
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });
  return {
    gateway,
    arrived,
    unavailable,
    failure,
    pairFailed,
    starting,
    start,
    run,
    renew,
    retry: refresh,
    configureTunnel,
    tunnelBusy,
    tunnelFailed,
  };
}

export type GatewayController = ReturnType<typeof observeGateway>;

function privateHost(host: string): boolean {
  if (host.startsWith("[")) {
    const mapped = /^\[::ffff:([0-9a-f]+):([0-9a-f]+)\]$/.exec(host);
    if (mapped) {
      const top = parseInt(mapped[1], 16);
      return privateHost(`${top >> 8}.${top & 255}.0.0`);
    }
    return /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host) || host === "[::1]";
  }
  if (host === "localhost" || (host.endsWith(".local") && !host.startsWith("."))) return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function normalizedRelayUrl(raw: string): string | null {
  const text = raw.trim();
  if (
    !/^(?:https?|wss?):\/\/[^/@\s]/i.test(text) ||
    /[\p{Cc}?#\\]/u.test(text) ||
    text.split("://")[1].split("/")[0].includes("@")
  )
    return null;
  try {
    const url = new URL(text);
    if (!url.hostname || url.username || url.password || url.port === "0") return null;
    const secure = url.protocol === "https:" || url.protocol === "wss:";
    if (!secure && !privateHost(url.hostname)) return null;
    return `${secure ? "https" : "http"}://${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export function normalizedIrohUrl(raw: string): string | null {
  const match = /^iroh:\/\/([0-9a-f]{64})$/i.exec(raw.trim());
  return match ? `iroh://${match[1].toLowerCase()}` : null;
}

export function formatIrohId(url: string): string {
  const id = url.startsWith("iroh://") ? url.slice(7, 71) : url;
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

export function normalizedTunnelUrl(raw: string): string | null {
  const text = raw.trim();
  const parts = /^(https|wss|tcp):\/\/([^/]+)(\/.*)?$/i.exec(text);
  if (!parts || text.length > 512 || /[?#\\\s\p{Cc}]/u.test(text) || /[@%,]|:$/.test(parts[2]))
    return null;
  try {
    const url = new URL(text);
    if (!url.hostname || url.port === "0") return null;
    if (url.protocol === "tcp:") return url.port && !parts[3] ? url.href : null;
    url.protocol = "wss:";
    return url.href;
  } catch {
    return null;
  }
}

function canonicalBase64Url(text: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(text)) return false;
  const last = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".indexOf(
    text.slice(-1),
  );
  switch (text.length % 4) {
    case 1:
      return false;
    case 2:
      return (last & 15) === 0;
    case 3:
      return (last & 3) === 0;
    default:
      return true;
  }
}

/** Mirror the host's v1 syntax before submitting a join, not its authentication. */
export function parsePairLink(text: string) {
  try {
    const url = new URL(text.trim());
    if (
      url.protocol !== "dnsh:" ||
      url.hostname.toLowerCase() !== "pair" ||
      url.username ||
      url.password ||
      url.port ||
      (url.pathname && url.pathname !== "/") ||
      /[\p{Cc}#]/u.test(text.trim())
    )
      return null;
    const args = url.searchParams;
    const seen = new Set<string>();
    for (const name of args.keys()) {
      if (!/^[vksnarti]$/.test(name) || seen.has(name)) return null;
      seen.add(name);
    }
    const key = args.get("k") ?? "";
    if (
      args.get("v") !== "1" ||
      key.length !== 43 ||
      !canonicalBase64Url(key) ||
      !canonicalBase64Url(args.get("s") ?? "")
    )
      return null;
    const addresses = (args.get("a") ?? "").split(",").some((value) => {
      const match = /^(?:\[[^\]]+\]|[^:[\]]+):(\d{1,5})$/.exec(value.trim());
      return !!match && Number(match[1]) > 0 && Number(match[1]) <= 65535;
    });
    const tunnel = args.get("t");
    const hints = args.get("i")?.split(",");
    if (hints) {
      if (
        !tunnel ||
        !normalizedIrohUrl(tunnel) ||
        hints.length > 5 ||
        new Set(hints).size !== hints.length
      )
        return null;
      for (const hint of hints) {
        if (/^(?:use1|usw1|euc1|aps1)-1\.relay\.n0\.iroh\.link\.$/.test(hint)) continue;
        const match = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(hint);
        if (
          !match ||
          !privateHost(match[1]) ||
          /^(127|100)\./.test(match[1]) ||
          match[1].split(".").some((part) => Number(part) > 255 || String(Number(part)) !== part) ||
          Number(match[2]) < 1 ||
          Number(match[2]) > 65535
        )
          return null;
      }
    }
    if (tunnel !== null) {
      if (
        args.has("a") ||
        args.has("r") ||
        (normalizedTunnelUrl(tunnel) !== tunnel && normalizedIrohUrl(tunnel) !== tunnel)
      )
        return null;
      return { relay: null, tunnel };
    }
    const relay = args.get("r");
    if (relay !== null && !normalizedRelayUrl(relay)) return null;
    return addresses || relay ? { relay } : null;
  } catch {
    return null;
  }
}
