import { mount, Scroll, signal, Text } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { RemoteHost, RpcParams } from "../../shared/domain-types";
import { SshHostsCard } from "../pages/devices/ssh-hosts";

mount(() => {
  const remoteHosts = signal<RemoteHost[]>([]);
  const failure = signal("");
  const store = {
    settings: () => ({ lang: "en-US" }), remoteHosts, refreshBootstrap() {},
    call(action: string, params: RpcParams<"remote/save">) {
      const others = remoteHosts().filter(h => h.id !== params.id);
      if (action === "remote/delete") {
        remoteHosts.set(others);
        return { ok: true };
      }
      if (action !== "remote/save" || params.kind !== "ssh") throw Error(action);
      if (params.name === "fail") { failure.set("Could not save"); return null; }
      failure.set("");
      const host: RemoteHost = { ...params, kind: params.kind, id: params.id ?? `h${remoteHosts().length + 1}`,
        port: params.port ?? 0, username: params.username ?? null, relayUrl: null, connected: false, latencyMs: null,
        fingerprint: params.id ? params.fingerprint ?? null : "fixture-key", hasDsh: params.hasDsh ?? false };
      remoteHosts.set([...others, host]);
      return host;
    },
    async callAsync(action: string, { id }: { id: string }) {
      if (action !== "remote/probe" || !remoteHosts().some(h => h.id === id)) throw Error(action);
      return { ok: true, hasDsh: true, fingerprint: "fixture-key", detail: "DSH detected" };
    },
  } as unknown as DshStore;
  return <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentStyle={{ padding: 14 }}>
    <SshHostsCard store={store} onboarding edit={() => { throw Error("Unexpected management dialog"); }} />
    <If when={failure()}><Text>{failure()}</Text></If>
    <Each of={remoteHosts()} key={h => h.id}>{h =>
      <Text>{`${h().id} ${h().fingerprint ?? "-"} ${h().hasDsh}`}</Text>
    }</Each>
  </Scroll>;
});
