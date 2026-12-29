import type { DshStore } from "./app-store";
import type { ProviderSnapshot } from "./providers";
import type { UsageData, UsageRequest } from "./usage";

interface Summary {
  sessionId: string;
  updatedAt: number;
  running?: boolean;
  origin?: string;
  parentSessionId?: string;
  projections?: { values?: { subagentTiming?: { lastTurnEndedAt?: number } } };
}

interface Route {
  provider?: string;
  model?: string;
}

interface Sample {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
}

interface Event {
  seq: number;
  time: number;
  type: string;
  data: Route & {
    inherited?: boolean;
    id?: string;
    header?: { config?: Route };
    route?: Route;
    request?: Route;
    metadata?: { modelRequest?: { config?: Route } };
    message?: { source?: Route };
    usage?: Sample;
    stream?: { chunk?: { type: string; usage?: Sample; reason?: { kind?: string } } }[];
  };
}

interface Page {
  cursor: number;
  hasMore: boolean;
  records: { event: Event }[];
}

function count(value?: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function tokens(sample?: Sample) {
  // DSH separates uncached input, reads and writes. Older prompt_tokens includes both caches.
  const cachedTokens = count(sample?.cacheReadTokens ?? sample?.prompt_cache_hit_tokens);
  const cacheWriteTokens = count(sample?.cacheWriteTokens);
  const outputTokens = count(sample?.outputTokens ?? sample?.completion_tokens);
  const input = count(sample?.inputTokens);
  const total = count(sample?.totalTokens);
  const inclusive = input === null ? count(sample?.prompt_tokens)
    : count(input + (cachedTokens ?? 0) + (cacheWriteTokens ?? 0));
  let inputTokens = inclusive;
  if (sample?.totalTokens !== undefined && outputTokens !== null && inclusive !== null) {
    const prompt = total === null ? null : count(total - outputTokens);
    const complete = cachedTokens !== null && cacheWriteTokens !== null;
    inputTokens = prompt !== null && prompt >= inclusive && (!complete || prompt === inclusive) ? prompt : null;
  }
  if (sample?.reasoningTokens !== undefined && outputTokens !== null && sample.reasoningTokens > outputTokens) {
    inputTokens = null;
  }
  return { inputTokens, outputTokens, cachedTokens, cacheWriteTokens };
}

function settlement(event: Event) {
  const { data, type } = event;
  let route: Route | undefined;
  let sample = data.usage;
  let failed = false;
  if (type === "assistant/message" || type === "assistant/attempt") {
    route = data.message?.source;
    failed = type === "assistant/attempt";
    // Only the final usage sample is authoritative. Reasoning is part of output.
    const stream = data.stream ?? [];
    for (let i = stream.length - 1; i >= 0; i--) {
      const chunk = stream[i].chunk;
      if (chunk?.type === "usage") {
        sample ??= chunk.usage;
        break;
      }
      if (chunk?.type === "finish") {
        if (chunk.reason?.kind === "error") failed = true;
        if (chunk.reason?.kind === "aborted") failed = false;
      }
    }
  } else {
    // Auxiliary calls have an explicit dispatch record, often without a usage report.
    if (type === "session/title-llm-request") route = data.route;
    if (type === "plugin:timeline/request") route = data.request;
    if (type === "plugin:translator/request") route = data.metadata?.modelRequest?.config;
    if (!route) return;
  }
  return { provider: route?.provider ?? "", model: route?.model ?? "", failed, ...tokens(sample) };
}

async function readSession(
  summary: Summary,
  start: number,
  endpoints: Map<string, string>,
  events: (request: object) => Promise<Page>,
) {
  const { sessionId, parentSessionId } = summary;
  const address = summary.origin === "subagent"
    ? { kind: "subagent", parentSessionId, childSessionId: sessionId, mode: "unknown" }
    : { kind: "session", sessionId };
  const requests: UsageRequest[] = [];
  const failures = new Set<string>();
  const pending: UsageRequest[] = [];
  let throughSeq: number | undefined;
  let beforeSeq: number | undefined;
  // updatedAt reflects the last human prompt. A long turn can finish days later.
  let probing = summary.updatedAt < start && !summary.running;
  let maxMessages = probing ? 1 : 32;
  for (;;) {
    let page: Page;
    try {
      page = await events({ address, throughSeq, beforeSeq, maxMessages });
    } catch (error) {
      if (maxMessages === 1 || !/RESPONSE_TOO_LARGE|HTTP 413/.test(String(error))) throw error;
      maxMessages = Math.floor(maxMessages / 2);
      continue;
    }
    throughSeq ??= page.cursor;
    if (throughSeq !== page.cursor || !Number.isSafeInteger(throughSeq) || !Array.isArray(page.records)) {
      throw Error("Invalid session history cut");
    }
    // Consume the page backwards, retaining only attribution and counters across pages.
    for (let i = page.records.length - 1; i >= 0; i--) {
      const event = page.records[i].event;
      const { type, seq, time, data } = event;
      if (!Number.isSafeInteger(seq) || seq < 0 || seq >= (beforeSeq ?? throughSeq + 1)) {
        throw Error("Invalid session history sequence");
      }
      beforeSeq = seq;
      if (time < start || (type === "session/end-seed" && data.inherited)) return requests;
      if (type === "request/header" || type === "request/context") {
        const route = type === "request/header" ? data.header?.config : data;
        if (!route?.provider || !route.model) continue;
        for (const item of pending) {
          item.provider = route.provider;
          item.model = route.model;
          item.endpoint = endpoints.get(route.provider) ?? "";
        }
        pending.length = 0;
        continue;
      }
      if (type === "plugin:timeline/failure" && data.id) failures.add(data.id);
      const result = settlement(event);
      if (!result) continue;
      if (!Number.isSafeInteger(time) || time > 8.64e15) throw Error("Invalid request time");
      const item = { ...result, id: sessionId + ":" + seq, sessionId, time,
        endpoint: endpoints.get(result.provider) ?? "" };
      if (type === "plugin:timeline/request" && data.id) item.failed = failures.delete(data.id);
      if (!item.provider || !item.model) pending.push(item);
      requests.push(item);
    }
    if (!page.hasMore) return requests;
    if (!page.records.length || !beforeSeq) throw Error("Incomplete session history");
    if (probing) {
      maxMessages = 32;
      probing = false;
    }
  }
}

export async function readUsage(
  store: Pick<DshStore, "deviceScope" | "requestAsync">,
  start: number,
  cancelled: () => boolean,
  progress?: (completed: number, total: number) => void,
): Promise<UsageData> {
  const scope = store.deviceScope();
  function checkScope() {
    if (cancelled() || store.deviceScope() !== scope) throw Error("usage/cancelled");
  }
  async function sessionList() {
    if (start > 0 && scope.startsWith('["local",')) {
      const result = await store.requestAsync<{ items: Summary[] }>("usage/recent", { since: start }).catch(() => null);
      checkScope();
      if (Array.isArray(result?.items)) return result;
    }
    return store.requestAsync<{ items: Summary[] }>("dsh/rpc", { method: "session/list", args: { _request: {} } });
  }
  checkScope();
  const [list, snapshot] = await Promise.all([
    sessionList(),
    store.requestAsync<ProviderSnapshot>("providers/list").catch(() => null),
  ]);
  checkScope();
  const endpoints = new Map<string, string>();
  const providerNames = new Map<string, string>();
  for (const provider of snapshot?.providers ?? []) {
    if (provider.displayName) providerNames.set(provider.id, provider.displayName);
    // Project only the configured authority. Exclude URL credentials, path, query and fragment.
    const host = /^https?:\/\/(?:[^/?#@]*@)?([^/?#@]+)(?:[/?#]|$)/i.exec(provider.baseURL)?.[1];
    if (host) endpoints.set(provider.id, host.toLowerCase());
  }
  const sessions = new Map<string, Summary>();
  for (const item of list.items) {
    const ended = item.projections?.values?.subagentTiming?.lastTurnEndedAt;
    if (!item.running && item.origin === "subagent" && ended !== undefined && ended < start) continue;
    sessions.set(item.sessionId, item);
  }
  const queue = sessions.values();
  const requests: UsageRequest[] = [];
  let unreadableSessions = 0, completed = 0;
  progress?.(0, sessions.size);
  async function events(request: object) {
    checkScope();
    const page = await store.requestAsync<Page>("dsh/rpc", { method: "session/events", args: { request } });
    checkScope();
    return page;
  }
  async function worker() {
    for (const session of queue) {
      checkScope();
      try {
        const rows = await readSession(session, start, endpoints, events);
        for (const item of rows) requests.push(item);
      } catch {
        checkScope();
        unreadableSessions++;
      }
      progress?.(++completed, sessions.size);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, sessions.size) }, worker));
  checkScope();
  return { requests, unreadableSessions, providerNames };
}
