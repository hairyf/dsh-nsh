import assert from "node:assert/strict";
import { test } from "bun:test";
import { usageCacheHitRate, usageStatistics, type UsageData } from "../../shared/usage";
import { readUsage } from "../../shared/usage-history";

const now = new Date(2026, 7, 31, 12).getTime(); // Monday
const session = { sessionId: "s", updatedAt: now };
const source = { provider: "alpha", model: "shared" };
const usage = { inputTokens: 25, outputTokens: 20, reasoningTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 15 };

function event(seq: number, type: string, data: object, time = now) {
  return { type: "event", event: { type, seq, data, time } };
}

function message(seq: number, provider = "alpha", time = now) {
  return event(seq, "assistant/message", { message: { source: { ...source, provider } }, usage }, time);
}

type Request = { address: { kind: string; sessionId?: string; childSessionId?: string }; beforeSeq?: number; throughSeq?: number; maxMessages: number };
function host(items: object[], events: (request: Request) => unknown) {
  return {
    deviceScope: () => "local",
    async requestAsync<T>(action: string, args?: Record<string, unknown>): Promise<T> {
      if (action === "providers/list") return { providers: [
        { id: "alpha", displayName: "Alpha", baseURL: "https://user:secret@EXAMPLE.com:8888/v1?token=hidden" },
      ] } as T;
      assert.equal(action, "dsh/rpc");
      if (args?.method === "session/list") {
        assert.deepEqual(args.args, { _request: {} });
        return { items } as T;
      }
      assert.equal(args?.method, "session/events");
      return events((args.args as { request: Request }).request) as T;
    },
  };
}

test("usage resolves paged model identities, separates same-name models and computes weighted cache rates", async () => {
  const store = host([session, session], request => {
    assert.deepEqual(request.address, { kind: "session", sessionId: "s" });
    if (request.beforeSeq === undefined) return { cursor: 6, hasMore: true, records: [
      event(3, "assistant/attempt", { stream: [
        { chunk: { type: "usage", usage } },
        { chunk: { type: "usage", usage: { inputTokens: 100, outputTokens: 1, cacheReadTokens: 0 } } },
        { chunk: { type: "finish", reason: { kind: "error" } } },
      ] }),
      event(4, "llm/retry-started", {}),
      message(5),
      message(6, "beta"),
    ] };
    assert.equal(request.throughSeq, 6);
    assert.equal(request.beforeSeq, 3);
    return { cursor: 6, hasMore: false, records: [
      message(0), event(1, "session/end-seed", { inherited: true }),
      event(2, "request/header", { header: { config: source } }),
    ] };
  });
  const progress: number[][] = [];
  const data = await readUsage(store, 0, () => false, (...counts) => progress.push(counts));
  assert.deepEqual(progress, [[0, 1], [1, 1]]);
  const stats = usageStatistics(data, "all", now);
  assert.deepEqual(stats.totals, { requests: 3, failedRequests: 1, unknownRequests: 0, tokens: 341,
    inputTokens: 300, outputTokens: 41, cachedTokens: 120, cacheWriteTokens: 30, cacheReportedInputTokens: 300 });
  assert.equal(usageCacheHitRate(stats.totals), 0.4);
  assert.deepEqual(stats.models.map(item => [item.name, item.providerName, item.tokens]), [
    ["shared", "Alpha", 221], ["shared", "beta", 120],
  ]);
  assert.deepEqual(stats.providers.map(item => [item.name, item.cacheHitRate]), [["Alpha", 0.3], ["beta", 0.6]]);
  assert.deepEqual(stats.endpoints.map(item => item.name), ["example.com:8888", ""]);
  assert.equal(stats.endpoints[1].modelName, "shared");
  assert.equal(JSON.stringify(data).includes("secret"), false);
});

test("usage distinguishes absent telemetry, zeroes, timeline errors and unreadable histories", async () => {
  const sub = { ...session, origin: "subagent", parentSessionId: "p" };
  const store = host([sub, { ...session, sessionId: "bad" }], request => {
    if (request.address.sessionId === "bad") throw Error("offline");
    assert.deepEqual(request.address, { kind: "subagent", parentSessionId: "p", childSessionId: "s", mode: "unknown" });
    return { cursor: 4, hasMore: false, records: [
      event(0, "assistant/message", { message: { source }, usage: { inputTokens: 3, outputTokens: 1, totalTokens: 12 } }),
      event(1, "session/title-llm-request", { route: source }),
      event(2, "plugin:timeline/request", { id: "report", request: source }),
      event(3, "plugin:timeline/failure", { id: "report" }),
      event(4, "assistant/message", { message: { source }, usage: { prompt_tokens: 0, completion_tokens: 0 } }),
    ] };
  });
  const result = usageStatistics(await readUsage(store, 0, () => false), "today", now);
  assert.equal(result.unreadableSessions, 1);
  assert.equal(result.totals.tokens, 12);
  assert.equal(result.totals.requests, 4);
  assert.equal(result.totals.failedRequests, 1);
  assert.equal(result.totals.unknownRequests, 2);
  assert.equal(usageCacheHitRate(result.totals), null);
});

test("usage keeps cross-midnight turns, stops at the date cut and rejects stale devices", async () => {
  const start = new Date(2026, 7, 31).getTime();
  const store = host([{ ...session, updatedAt: start - 10 }], request => {
    assert.equal(request.maxMessages, 1);
    return { cursor: 2, hasMore: true, records: [message(1, "alpha", start - 1), message(2)] };
  });
  const data = await readUsage(store, start, () => false);
  assert.deepEqual(data.requests.map(item => item.id), ["s:2"]);
  const stale = host([session], () => {
    stale.deviceScope = () => "other";
    return { cursor: 0, hasMore: false, records: [message(0)] };
  });
  await assert.rejects(readUsage(stale, start, () => false), /cancelled/);
});

test("usage ignores contradictory token totals and distinguishes cancelled attempts from failures", async () => {
  const store = host([session], () => ({ cursor: 5, hasMore: false, records: [
    event(0, "request/context", source),
    event(1, "assistant/attempt", { stream: [{ chunk: { type: "finish", reason: { kind: "aborted" } } }] }),
    event(2, "plugin:translator/request", { metadata: { modelRequest: { config: source } } }),
    event(3, "assistant/message", { message: { source }, usage: { ...usage, totalTokens: 400 } }),
    event(4, "session/end-seed", {}),
    message(5),
  ] }));
  const result = usageStatistics(await readUsage(store, 0, () => false), "today", now);
  assert.equal(result.totals.failedRequests, 0);
  assert.equal(result.totals.requests, 4);
  assert.equal(result.totals.unknownRequests, 3);
  assert.equal(result.totals.tokens, 120);
});

test("usage prefilters local sessions only, falling back when the host lacks metadata support", async () => {
  const store = host([session], () => ({ cursor: 0, hasMore: false, records: [message(0)] }));
  const original = store.requestAsync;
  const since = now - 100;
  let probes = 0;
  store.requestAsync = async <T>(action: string, args?: Record<string, unknown>): Promise<T> => {
    if (action !== "usage/recent") return original(action, args);
    probes++;
    assert.deepEqual(args, { since });
    if (probes === 1) return { items: [] } as T;
    throw Error("unsupported");
  };
  store.deviceScope = () => JSON.stringify(["local", null, "nsh"]);
  assert.equal((await readUsage(store, since, () => false)).requests.length, 0);
  assert.equal((await readUsage(store, since, () => false)).requests.length, 1);
  assert.equal((await readUsage(store, 0, () => false)).requests.length, 1);
  store.deviceScope = () => JSON.stringify(["remote", "id", "nsh"]);
  assert.equal((await readUsage(store, since, () => false)).requests.length, 1);
  assert.equal(probes, 2);
});

test("usage reduces oversized pages and discards incomplete cuts", async () => {
  const store = host([session, { ...session, sessionId: "changed" }], request => {
    if (request.maxMessages > 16) throw Error("HTTP 413");
    if (request.beforeSeq === undefined) return { cursor: 1, hasMore: true, records: [message(1)] };
    const cursor = request.address.sessionId === "changed" ? 2 : 1;
    return { cursor, hasMore: false, records: [message(0)] };
  });
  const result = await readUsage(store, 0, () => false);
  assert.equal(result.unreadableSessions, 1);
  assert.deepEqual(result.requests.map(request => request.id), ["s:1", "s:0"]);
});

test("usage uses local calendar boundaries, fills gaps and computes streaks from Monday-first weeks", async () => {
  const dates = [new Date(2026, 1, 28, 23), new Date(2026, 2, 1), new Date(2026, 7, 29), new Date(2026, 7, 30, 13)];
  const store = host([session], () => ({ cursor: 3, hasMore: false,
    records: dates.map((date, seq) => message(seq, "alpha", date.getTime())) }));
  const data: UsageData = await readUsage(store, 0, () => false);
  const result = usageStatistics(data, "lastSixMonths", now);
  assert.equal(result.calendar?.startDate, "2026-03-01");
  assert.equal(result.calendar?.endDate, "2026-08-31");
  assert.equal(result.calendar?.days[0].key, "2026-02-23");
  assert.equal(result.calendar?.activeDays, 3);
  assert.equal(result.calendar?.currentStreak, 2);
  assert.equal(result.calendar?.longestStreak, 2);
  assert.equal(result.calendar?.totalTokens, 360);
  assert.equal(result.buckets[1].inputTokens, 0);
  assert.equal(usageStatistics(data, "thisWeek", now).totals.requests, 0);
  assert.equal(usageStatistics(data, "thisMonth", now).totals.requests, 2);
  assert.equal(usageStatistics(data, "last24Hours", now).totals.requests, 1);
});
