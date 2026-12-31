import type { DshStore } from "../../../../../client/shared/app-store";

export const forgeTools = {
  github: { cli: "gh", product: "GitHub" },
  gitlab: { cli: "glab", product: "GitLab" },
};
export type Forge = keyof typeof forgeTools;

export function missingTool(
  t: (zh: string, en: string) => string,
  tool: (typeof forgeTools)[Forge],
) {
  const { cli, product } = tool;
  return t(
    "未找到 " + cli + " 命令。请先安装 " + product + " CLI 并登录。",
    "The " + cli + " command was not found. Install " + product + " CLI and sign in first.",
  );
}

export interface HostSettings {
  revision: number;
  writable: boolean;
  hosts: string[];
  taken: string[];
}

interface Namespace {
  ns: string;
  revision: number;
  value: { hosts?: string[] };
}

export interface Readiness {
  state: "ready" | "unauthenticated" | "tool-missing" | "unavailable";
  message: string | null;
  signIn: { command: string } | null;
}

const hostName = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d+)?$/i;

export function parseHost(text: string) {
  let host = text.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    try {
      host = new URL(host).host;
    } catch {
      return null;
    }
  }
  return hostName.test(host) ? host.toLowerCase() : null;
}

function decode(namespace?: Namespace) {
  const hosts = namespace?.value?.hosts;
  if (!namespace || !Number.isSafeInteger(namespace.revision) || !Array.isArray(hosts) ||
      !hosts.length || !hosts.every(host => typeof host === "string" && hostName.test(host))) return null;
  return { revision: namespace.revision, hosts };
}

type Host = Pick<DshStore, "requestAsync">;

export async function readHosts(store: Host, forge: Forge): Promise<HostSettings | null> {
  const settings = await store.requestAsync<{ writable: boolean; namespaces: Namespace[] }>("dsh/rpc", {
    method: "settings/describe", args: {},
  });
  const row = (provider: Forge) => decode(settings.namespaces.find(item => item.ns === "forge-" + provider));
  const current = row(forge);
  if (!current) return null;
  const other = row(forge === "github" ? "gitlab" : "github");
  return { ...current, writable: settings.writable === true, taken: other?.hosts.map(h => h.toLowerCase()) ?? [] };
}

export async function saveHosts(store: Host, forge: Forge, current: HostSettings, hosts: string[]) {
  const ns = "forge-" + forge;
  const view = await store.requestAsync<Namespace>("dsh/rpc", {
    method: "settings/mutate",
    args: { ns, expectedRevision: current.revision, ops: [{ op: "set", path: ["hosts"], value: hosts }] },
  });
  const accepted = decode(view);
  if (!accepted || view.ns !== ns) throw new Error("Invalid forge settings response");
  return { ...current, ...accepted };
}
