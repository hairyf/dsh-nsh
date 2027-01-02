export interface GatewayPairing {
  link: string;
  /** Unix milliseconds. The host issues and expires the link; the UI only displays it. */
  expires: number;
  /** Square matrix of 0/1 modules, without the quiet zone. */
  qrRows: string[];
}

export interface GatewayDevice {
  id: string;
  name: string;
  platform: string;
  computer: boolean;
  online: boolean;
  sessionAccess?: boolean;
  path: "lan" | "p2p" | "relay" | "tunnel" | null;
  lastSeen: number | null;
}

export interface GatewayRelay {
  enabled: boolean;
  url: string | null;
  hasToken: boolean;
  status: "off" | "connecting" | "connected" | "error";
  error: string | null;
}

export type TunnelMode = "iroh" | "quick" | "custom";
export type TunnelCommand =
  | { mode: "iroh" | "quick" }
  | { mode: "custom"; url: string }
  | { mode: "stop"; target: TunnelMode };

export interface GatewayTunnel {
  mode: TunnelMode;
  localPort: number;
  customUrl: string | null;
  installed: boolean;
  status: "off" | "downloading" | "verifying" | "starting" | "ready" | "error";
  error?:
    | "download"
    | "verify"
    | "bind"
    | "start"
    | "unsupported"
    | "disconnected"
    | "rate-limit"
    | "pairing";
  percent?: number;
  /** Earliest local retry after a failed allocation, in Unix milliseconds. */
  retryAt?: number;
  url?: string;
  pairing?: GatewayPairing | null;
}

export interface GatewayState {
  id: string;
  name: string;
  listening: boolean;
  port: number | null;
  addresses: string[];
  firewall: string | null;
  pairing: GatewayPairing | null;
  tunnel?: GatewayTunnel;
  tunnels?: Record<TunnelMode, GatewayTunnel>;
  relay: GatewayRelay | null;
  devices: GatewayDevice[];
}

/** Omitted fields are unchanged; null explicitly clears an existing value. */
export type GatewayRelayPatch = { enabled?: boolean; url?: string | null; token?: string | null };
type NoParams = Record<string, never>;
export interface GatewayRpcMap {
  "remote/gatewayStart": [NoParams, GatewayState];
  "remote/gatewayStatus": [NoParams, GatewayState];
  "remote/gatewayPair": [{ renew?: boolean }, GatewayState];
  "remote/gatewayTunnel": [TunnelCommand, GatewayState];
  "remote/gatewayCancel": [NoParams, GatewayState];
  "remote/gatewayJoin": [{ link: string; relayToken?: string }, GatewayState];
  "remote/gatewayRename": [{ name: string }, GatewayState];
  "remote/gatewaySessionAccess": [{ id: string; enabled: boolean }, GatewayState];
  "remote/gatewayForget": [{ id: string }, GatewayState];
  "remote/gatewayRelay": [GatewayRelayPatch, GatewayState];
}
