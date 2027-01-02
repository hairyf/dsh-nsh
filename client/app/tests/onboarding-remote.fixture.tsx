import { locale, mount, platform, signal, Storage, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { RemoteAccountSnapshot } from "../../shared/contracts/remote-account";
import { RemoteAccountCard } from "../pages/remote-account";

const saved = "https://saved.invalid";
const providers = [
  { id: "github", displayName: "GitHub" },
  { id: "custom", displayName: "Example" },
];
const host = {
  deviceId: "computer",
  name: "Laptop",
  platform: "Linux",
  online: true,
  membershipId: "member",
  clientVersion: null,
  harnessVersion: "1.2",
  lastSeenAt: null,
};

mount(() => {
  const scenario = signal<string | null>(null);
  void Storage.getItem("scenario").then((value) => scenario.set(value ?? "login"));
  const requests = signal(0),
    logins = signal(0),
    stale = signal(false);
  const membership = signal("");
  const connected = signal(false);
  let requested = false;
  let refreshes = 0;
  const deletes = signal(0);
  let initial = true,
    verifying = false;
  let state: RemoteAccountSnapshot = {
    serverUrl: saved,
    signedIn: false,
    account: null,
    deviceId: null,
    provider: null,
    hosts: [],
    providers: [],
    busy: null,
    needs2fa: false,
    waitingForBrowser: false,
    error: null,
  };
  function update(change: Partial<RemoteAccountSnapshot>) {
    state = { ...state, error: null, busy: null, ...change };
    return state;
  }
  const store = {
    settings: () => ({ lang: locale() }),
    runtime: () => ({ connected: connected() }),
    pairedComputers: () => [{ id: "remote-computer", connected: connected() }],
    async requestAsync(action: string, params: Record<string, string>) {
      if (action === "remote/accountRemoveHost") {
        const selected = state.hosts.find(
          (h) => h.deviceId === params.deviceId && h.membershipId === params.membershipId,
        );
        if (!selected || membership()) throw Error("Unexpected deletion");
        deletes.update((n) => n + 1);
        if (scenario() === "unconfirmed") {
          await new Promise<void>((resolve) => setTimeout(resolve, 400));
          return update({ error: "REMOVE_UNCONFIRMED" });
        }
        if (deletes() === 1) return update({ error: "REMOVE_FAILED" });
        return update({ hosts: state.hosts.filter((h) => h !== selected) });
      }
      if (
        action === "remote/accountLogin" ||
        action === "remote/accountOAuth" ||
        action === "remote/accountLogout"
      )
        return store.request(action, params);
      if (action !== "remote/accountStatus") throw Error(action);
      if (initial) {
        initial = false;
        if (scenario() === "failure") throw Error("private-diagnostic");
        if (scenario() === "oauth") return update({ providers });
        if (scenario() === "revoked")
          return update({
            signedIn: true,
            account: "demo",
            hostError: "HOST_REVOKED",
            hosts: [host],
          });
        if (scenario() === "approval")
          return update({
            signedIn: true,
            account: "demo",
            hosts: [
              host,
              {
                ...host,
                deviceId: "other",
                membershipId: "other",
                platform: "win32",
                harnessVersion: "0.4.1-alpha.1",
              },
            ],
          });
        if (scenario() === "gateway")
          return update({
            signedIn: true,
            account: "demo",
            hosting: true,
            online: false,
            error: "GATEWAY_FAILED",
            hosts: [{ ...host, online: false }],
          });
        if (scenario() === "brands")
          return update({
            providers: [
              providers[0],
              { id: "google", displayName: "Google" },
              { id: "zhihu", displayName: "知乎" },
              { id: "qq", displayName: "QQ" },
              { id: "dsbot", displayName: "DSBot" },
            ],
          });
        if (scenario() === "delete")
          return update({
            signedIn: true,
            account: "demo",
            hosting: platform.desktop,
            online: false,
            hosts: [
              { ...host, clientVersion: "0.1.0+dsh-nsh.1" },
              {
                ...host,
                deviceId: "offline",
                membershipId: "other",
                platform: "win32",
                online: false,
              },
            ],
          });
        if (scenario() === "signed-in" || scenario() === "unconfirmed")
          return update({ signedIn: true, account: "demo", hosts: [host] });
        if (scenario() === "connect")
          return update({
            signedIn: true,
            account: "demo",
            hosts: [{ ...host, clientVersion: "0.1.0+dsh-nsh.1" }],
          });
      }
      switch (state.busy) {
        case "providers": {
          if (scenario() === "failure" && requests() === 1)
            return update({ error: "CONNECTION_FAILED" });
          if (scenario() === "race" && state.serverUrl === saved) {
            const old = { ...state, busy: null, providers };
            stale.set(true);
            await new Promise<void>((resolve) => setTimeout(resolve, 600));
            return old;
          }
          return update({ providers: state.serverUrl === saved ? providers : providers.slice(1) });
        }
        case "login":
          return update({ needs2fa: true });
        case "verify":
          return verifying
            ? update({ signedIn: true, needs2fa: false, account: "demo", hosts: [host] })
            : update({ error: "AUTH_INVALID" });
        case "oauth":
          return update({ busy: "oauth", waitingForBrowser: true });
        case "refresh":
          if (scenario() === "gateway") return update({ online: true, hosts: [host] });
          if (scenario() === "unconfirmed") return update({ hosts: [] });
          if (scenario() === "approval") {
            refreshes++;
            const other = state.hosts.filter((h) => h.deviceId === "other");
            return update({
              hosts: refreshes === 2 ? other : [{ ...host, online: refreshes > 2 }, ...other],
            });
          }
          return update({ hosts: [{ ...host, online: false }] });
        case "logout":
          return update({});
        default:
          return state;
      }
    },
    request(action: string, params: Record<string, string>) {
      switch (action) {
        case "remote/accountProviders":
          if (params.serverUrl !== state.serverUrl) throw Error("unexpected server");
          requests.set(requests() + 1);
          return update({ busy: "providers" });
        case "remote/accountSetServer":
          if (params.serverUrl !== "https://new.invalid")
            return update({ error: "INVALID_SERVER" });
          return update({ serverUrl: params.serverUrl, providers: [], busy: "providers" });
        case "remote/accountLogin":
          if (
            params.serverUrl !== state.serverUrl ||
            params.email !== "demo@example.invalid" ||
            params.password !== "test-only"
          )
            throw Error("invalid fixture login");
          logins.set(logins() + 1);
          return update({ busy: "login" });
        case "remote/accountVerify":
          verifying = params.code === "123456";
          return update({ busy: "verify" });
        case "remote/accountOAuth":
          if (params.providerId !== "github" || params.serverUrl !== saved)
            throw Error("unexpected provider");
          return update({ busy: "oauth" });
        case "remote/accountOpen":
          return { loginUrl: `${saved}/authorize` };
        case "remote/accountCancel":
          return update({ needs2fa: false, waitingForBrowser: false });
        case "remote/accountRefresh":
          return update({ busy: "refresh" });
        case "remote/accountLogout":
          return update({
            busy: "logout",
            signedIn: false,
            account: null,
            hosts: [],
            hostError: null,
          });
        default:
          throw Error(action);
      }
    },
  } as unknown as DshStore;
  return (
    <View style={{ padding: 20, gap: 8 }}>
      <If when={scenario() !== null}>
        <RemoteAccountCard
          store={store}
          inlineLogin={!platform.desktop}
          onConnect={
            scenario() === "approval" || scenario() === "connect" || scenario() === "delete"
              ? async (row) => {
                  if (scenario() === "approval") {
                    if (row.deviceId === "other") return "gateway/link-unavailable";
                    await new Promise<void>((resolve) => setTimeout(resolve, 500));
                    if (!requested) {
                      requested = true;
                      return "gateway/approval-required";
                    }
                    connected.set(true);
                  }
                  membership.set(row.membershipId);
                }
              : undefined
          }
          onDisconnect={
            scenario() === "approval"
              ? () => {
                  connected.set(false);
                  return true;
                }
              : undefined
          }
        />
      </If>
      <If when={!!membership()}>
        <Text>{membership()}</Text>
      </If>
      <Text>{`discovery:${requests()} login:${logins()}`}</Text>
      <If when={scenario() === "delete" || scenario() === "unconfirmed"}>
        <Text>{"deletes:" + deletes()}</Text>
      </If>
      <If when={stale()}>
        <Text>poll in flight</Text>
      </If>
    </View>
  );
});
