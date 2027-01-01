import { host, mount, platform, View } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../shared/app-store";
import type { BootstrapSnapshot } from "../../../shared/domain-types";
import type { GatewayState, GatewayTunnel } from "../../../shared/contracts/gateway";
import { Devices } from "../devices";
import { MobileDevices } from "./mobile-devices";
import { createMobileConnection } from "../../utils/mobile-connection";

const SAMPLE_KEY = "A".repeat(43);
const SAMPLE_IROH_ID = "0123456789abcdef".repeat(4);
const SAMPLE_QR = [
  "111111101010101111111",
  "100000100101001000001",
  "101110101010101011101",
  "101110100101001011101",
  "101110101010101011101",
  "100000100101001000001",
  "111111101010101111111",
  "000000001100100000000",
  "101101110011011010110",
  "010010001100100101001",
  "101101110011011010110",
  "010010001100100101001",
  "101101110011011010110",
  "000000001010101000000",
  "111111100101010101010",
  "100000101010101010101",
  "101110100101010101010",
  "101110101010101010101",
  "101110100101010101010",
  "100000101010101010101",
  "111111100101010101010",
];

function makePairing(suffix: string, expired = false) {
  return {
    link: `dnsh://pair?v=1&k=${SAMPLE_KEY}&s=c2FtcGxl&n=Workstation&${suffix}`,
    expires: Date.now() + (expired ? -10_000 : 120_000),
    qrRows: SAMPLE_QR,
  };
}

mount(() => {
  const native = new Backend();
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  snapshot.settings.lang = "zh-CN";
  snapshot.runtime.connected = true;
  snapshot.pairedComputers = [
    {
      id: "pc-iroh",
      name: "Studio Mac",
      publicKey: SAMPLE_KEY,
      addresses: [`iroh://${SAMPLE_IROH_ID}`],
      platform: "macos",
      relayUrl: null,
      lastConnectedAt: Date.now(),
      connected: true,
    },
    {
      id: "pc-tunnel",
      name: "Lab Linux",
      publicKey: "B".repeat(43),
      addresses: ["wss://desk.example.invalid/"],
      platform: "linux",
      relayUrl: null,
      lastConnectedAt: Date.now() - 60_000,
      connected: false,
    },
  ];
  let tunnel: GatewayTunnel = {
    mode: "quick",
    localPort: 45123,
    customUrl: null,
    installed: false,
    status: "off",
    pairing: null,
  };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const currentState = (): GatewayState => ({
    id: "host-sample",
    name: "Workstation",
    listening: true,
    port: 61868,
    addresses: ["192.168.1.24:61868"],
    firewall: "allowed",
    pairing: makePairing("a=192.168.1.24:61868"),
    tunnel,
    relay: { enabled: false, url: null, hasToken: false, status: "off", error: null },
    devices: [
      {
        id: "0123456789abcdef",
        name: "Pixel 9",
        platform: "android",
        computer: false,
        online: true,
        sessionAccess: false,
        path: "tunnel",
        lastSeen: Date.now(),
      },
    ],
  });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action) {
      if (action === "bootstrap") return ok(snapshot);
      if (action === "remote/hosts") return ok([]);
      return ok(null);
    },
    async dispatchAsync(action, payloadJson) {
      const params = payloadJson ? JSON.parse(payloadJson) : {};
      if (action === "remote/pairComputer") {
        return JSON.stringify({ ok: false, error: host.params.failure + ": " + params.link });
      }
      if (action === "remote/gatewayStatus" || action === "remote/gatewayPair") {
        return ok(currentState());
      }
      if (action === "remote/gatewayTunnel") {
        if (params.mode === "stop") {
          tunnel = {
            ...tunnel,
            status: "off",
            url: undefined,
            error: undefined,
            percent: undefined,
            pairing: null,
          };
        } else if (params.mode === "iroh") {
          const url = `iroh://${SAMPLE_IROH_ID}`;
          tunnel = {
            ...tunnel,
            mode: "iroh",
            status: "ready",
            url,
            error: undefined,
            pairing: makePairing(`t=${encodeURIComponent(url)}`),
          };
        } else if (params.mode === "quick") {
          tunnel = {
            ...tunnel,
            mode: "quick",
            status: "error",
            error: "rate-limit",
            url: undefined,
            pairing: null,
          };
        } else if (params.mode === "custom") {
          const url = String(params.url);
          tunnel = {
            ...tunnel,
            mode: "custom",
            customUrl: url,
            status: "ready",
            url,
            error: undefined,
            pairing: makePairing(`t=${encodeURIComponent(url)}`),
          };
        }
        return ok(currentState());
      }
      return ok(null);
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  return (
    <View style={{ flex: 1 }}>
      {platform.desktop ? (
        <Devices store={store} compact={false} navigate={() => {}} />
      ) : (
        <MobileDevices
          store={store}
          compact
          onboarding={!!host.params.failure}
          mobileConnection={createMobileConnection(store)}
          navigate={() => {}}
        />
      )}
    </View>
  );
});
