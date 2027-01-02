import { host, mount, platform, signal, Storage, Text, View } from "nsh";
import { NoticeToast } from "../ui/notice-toast";
import type { DshStore } from "../../shared/app-store";
import type { RemoteAccountSnapshot } from "../../shared/contracts/remote-account";
import type { RemoteHost, RpcParams } from "../../shared/domain-types";
import type { MobileConnection } from "../utils/mobile-connection";
import { Onboarding } from "../pages/onboarding";
import { PairNavigation } from "../pages/devices/pair-scan-page";
import { createModelSetup, ModelSetup } from "../pages/model-setup";
import { FirstLaunch } from "../ui/first-launch";

mount(() => {
  // This view fixture opens the chooser without a remembered target or via an explicit switch.
  // A paired row is not a last-used device; startup and recovery use Shell in app.test.ts.
  const connected = signal(platform.desktop);
  const choosing = signal(false),
    catalogErrors = signal<string[]>([]);
  const models = signal<string[]>([]);
  const paired = {
    id: "laptop",
    name: "Laptop",
    publicKey: "A".repeat(43),
    addresses: ["192.168.1.2:4000"],
    platform: "windows",
    lastConnectedAt: 1,
    connected: false,
  };
  const pairedComputers = signal<(typeof paired)[]>([]);
  const remoteHosts = signal<RemoteHost[]>([]);
  void Storage.getItem("fixture.paired").then((value) => {
    if (value === "true") pairedComputers.set([paired]);
  });
  const connection = {
    welcomeSeen: () => connected(),
    mode: () => (connected() ? { kind: "local" } : null),
    localAvailable: true,
    chooseLocal: () => {
      connected.set(true);
      choosing.set(false);
    },
    reopenOnboarding: () => choosing.set(true),
    leaveLocalSetup() {},
    busy: () => false,
    canReturnToApp: () => false,
    returnToApp: () => false,
    async pairComputer(link: string, relayToken?: string) {
      if (new URL(link).searchParams.has("r")) {
        if (relayToken !== "accepted") return { ok: false, error: "gateway/relay-auth" };
        pairedComputers.set([{ ...paired, addresses: [] }]);
      }
      // Native transport failures may echo a secret. Onboarding must never display them verbatim.
      return {
        ok: false,
        error: pairedComputers().length ? "gateway/approval-required" : `transport failed: ${link}`,
      };
    },
  } as unknown as MobileConnection;
  let signingIn = false,
    signedIn = false,
    attempts = 0,
    reads = 0;
  const starting = signal(false);
  void Storage.getItem("fixture.slowStart").then((slow) => {
    if (!slow) return;
    starting.set(true);
    setTimeout(() => starting.set(false), 4500);
  });
  const store = {
    settings: () => ({ lang: host.params.lang ?? "zh-CN" }),
    backend: { localFootprint: async () => JSON.stringify(host.params.footprint ?? {}) },
    starting,
    runtime: () => ({ connected: connected(), profile: "fixture" }),
    catalogErrors,
    catalogPending: () => false,
    models,
    pairedComputers,
    remoteHosts,
    channels: () => [],
    refreshBootstrap() {},
    call(action: string, params: RpcParams<"remote/save">) {
      if (action !== "remote/save") return null;
      const host: RemoteHost = {
        ...params,
        id: params.id ?? `host-${remoteHosts().length}`,
        kind: params.kind ?? "lan",
        port: params.port ?? 4820,
        username: params.username ?? null,
        fingerprint: params.fingerprint ?? null,
        relayUrl: null,
        hasDsh: params.hasDsh ?? false,
        connected: false,
        latencyMs: null,
      };
      remoteHosts.set([...remoteHosts().filter((item) => item.id !== host.id), host]);
      return host;
    },
    showNotice() {},
    startupFailure: () => null,
    progress: () => null,
    readCatalog(refresh = false) {
      if (!refresh || !signedIn) return;
      if (++attempts === 1) catalogErrors.set(["offline"]);
      else {
        catalogErrors.set([]);
        models.set(["deepseek"]);
      }
    },
    request(action: string) {
      if (action === "account/startSignIn") signingIn = true;
      if (action === "account/initializeDefaultModel") return {};
      if (action === "account/getState" && signingIn && ++reads === 2) signedIn = true;
      const state = {
        status: signedIn ? "credential-stored" : "signed-out",
        attempt: signingIn ? { id: "test", phase: signedIn ? "succeeded" : "initializing" } : null,
      };
      if (action === "account/watch") return { revision: 1, credentialsRevision: 0, state };
      if (action === "account/getState" || action === "account/startSignIn") return state;

      throw Error(action);
    },
    async requestAsync(action: string) {
      if (action === "remote/accountStatus")
        return {
          serverUrl: "https://example.invalid",
          signedIn: true,
          account: "fixture",
          deviceId: "phone",
          provider: null,
          hosts: [],
          providers: [],
          busy: null,
          needs2fa: false,
          waitingForBrowser: false,
          error: null,
        } satisfies RemoteAccountSnapshot;
      if (action === "providers/oauthList") return { providers: [] };
      const gateway = {
        id: "gateway",
        displayName: "Gateway",
        enabled: true,
        protocol: "openai-completions",
        baseURL: "https://example.invalid/v1",
        models: [{ id: "example", name: "Example", enabled: true }],
      };
      if (action === "providers/save") models.set(["example"]);
      return { revision: 1, providers: [gateway] };
    },
  } as unknown as DshStore;
  const setup = createModelSetup(store, connection);
  return (
    <View style={{ flex: 1 }}>
      <If
        when={connected() && !choosing()}
        else={
          <PairNavigation>
            <Onboarding store={store} connection={connection} onDone={() => {}} />
          </PairNavigation>
        }
      >
        <If when={setup()} else={<Text testID="chats">Chats</Text>}>
          <ModelSetup store={store} compact={!platform.desktop} connection={connection} />
        </If>
      </If>
      <NoticeToast />
      <If when={platform.desktop}>
        <FirstLaunch pending={starting} />
      </If>
    </View>
  );
});
