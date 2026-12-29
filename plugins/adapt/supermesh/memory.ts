import type { DshStore } from "../../../client/shared/app-store";
import { isAdapterActive } from "../../../client/inject/activation";
import { supportsPluginUI } from "../../../client/inject/visibility";
import { supermeshMeta } from "./meta";
import { api } from "./api";
import type { GetApiSupermeshMainAgentidMemoryResponse as Snapshot } from "./app/apis/index.type";

export type AgentSection = Snapshot["entries"][number]["section"];
export type AgentQuota = Snapshot["quota"];
export const agentSections: AgentSection[] = ["facts", "people", "groups", "decisions"];
export function meshActive(store: DshStore) {
  return supportsPluginUI(supermeshMeta) && isAdapterActive(store, supermeshMeta);
}
export async function meshScopes(store: DshStore) {
  const agents = await api.getMainAgents(store);
  return agents.map(({ id, name }) => ({
    id: "supermesh:" + id,
    name,
    kind: "supermesh" as const,
  }));
}
export async function agentMemory(
  store: DshStore,
  scope: string,
  action: string,
  params: {
    id?: string;
    entry?: { section?: AgentSection; text: string };
    previous?: { section?: AgentSection; text: string };
  },
  active: () => boolean,
) {
  const id = scope.slice("supermesh:".length);
  const current: Snapshot = await api.getMainAgentMemory(store, id);
  if (!active() || !meshActive(store) || current.mainAgentId !== id) throw Error("unavailable");
  if (action === "list") return current;
  const old = current.entries.find((entry) => entry.id === params.id);
  if (
    params.id &&
    (!old || old.content !== params.previous?.text || old.section !== params.previous?.section)
  )
    throw Error("conflict");
  let change;
  if (action === "delete" && old) change = { deleteId: old.id };
  else if (action === "save" && params.entry?.section) {
    const content = params.entry.text.trim().replace(/\s+/g, " ");
    if (!old && current.entries.length >= current.quota.maxEntries) throw Error("quota");
    if (
      content.length > current.quota.maxEntryChars ||
      current.quota.totalChars + content.length - (old?.content.length ?? 0) >
        current.quota.maxTotalChars
    )
      throw Error("quota");
    change = { upsert: { id: old?.id, section: params.entry.section, content } };
  } else throw Error("unavailable");
  return (await api.putMainAgentMemory(store, id, change)) as Snapshot;
}
