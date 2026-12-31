import { createDshStore, type NativeBackendLike } from "../../../client/shared/app-store";
import type { TranscriptState } from "../../../client/shared/domain-types";
import { providerPresets } from "../../../client/shared/provider-presets";

const branch = "perf/search",
  cwd = "/work/Atlas";
const models = [
  ["deepseek-custom", "deepseek-v4-pro"],
  ["deepseek-custom", "deepseek-v4-flash"],
  ["anthropic", "claude-sonnet-4-6"],
  ["openai", "gpt-5.4"],
  ["google", "gemini-3.1-pro-preview"],
  ["kimicodingplan", "kimi-k2.5"],
  ["mistral", "mistral-large-2512"],
].map(([provider, id]) => {
  const item = providerPresets.find((p) => p.id === provider)?.models.find((m) => m.id === id);
  if (!item) throw new Error(`Missing preset: ${provider}/${id}`);
  return { ...item, provider, id, label: item.name, efforts: ["high"] };
});
const model = `${models[0].provider}/${models[0].id}`;
const providers = providerPresets
  .filter((p) => p.id === "neartoken" || models.some((m) => m.provider === p.id))
  .map((p) => ({
    id: p.id,
    displayName: p.name,
    protocol: p.api,
    baseURL: p.baseURL,
    enabled: p.id !== "neartoken",
    hasApiKey: p.id !== "neartoken",
    models: p.models.filter((m) => models.some((c) => c.provider === p.id && c.id === m.id)),
  }));
const file = (path: string, patch: string) => ({
  path,
  patch,
  status: "M",
  staged: false,
  unstaged: true,
  binary: false,
  truncated: false,
  added: patch.match(/^\+/gm)?.length ?? 0,
  removed: patch.match(/^-/gm)?.length ?? 0,
});
const files = [
  file(
    "src/search.ts",
    `@@ -1,6 +1,14 @@
 import { rank } from './rank'
+import { cache } from './cache'
${" "}
 export function search(q: string) {
-  const key = q.toLowerCase()
-  return rank(key)
+  const key = q.trim().toLowerCase()
+  if (!key) return []
+
+  const hit = cache.get(key)
+  if (hit) return hit
+
+  const rows = rank(key)
+  cache.set(key, rows)
+  return rows
 }`,
  ),
  file(
    "src/cache.ts",
    `@@ -1,3 +1,6 @@
 import { LRUCache } from 'lru-cache'
${" "}
-export const cache = new Map()
+export const cache = new LRUCache({
+  max: 256,
+  ttl: 60_000,
+})`,
  ),
  file(
    "tests/search.spec.ts",
    `@@ -1,2 +1,6 @@
 import { search } from '../src/search'
${" "}
+it('ignores case', () => {
+  const hits = search('Atlas')
+  expect(search('atlas')).toEqual(hits)
+})`,
  ),
];

const messages = [
  "Speed up Atlas search and run the tests. Keep the ranking unchanged.",
  "### Search is 6× faster\n\nRepeat queries dropped from **48 ms** to **8 ms** on an index of 50,000 documents.\n\n- Normalized case and whitespace in `search.ts`\n- Cached the last **256** queries\n- Added a 60-second expiry\n\n**All 12 tests passed.** The top 10 results matched the original ranking for every query.",
];

export function atlasScene(bot: Record<string, unknown> = {}) {
  const now = Date.now();
  const sessions = [
    "Speed up Atlas search",
    "Index Markdown pages",
    "Keyboard shortcuts",
    "Filter by author",
    "Sync offline drafts",
    "Highlight matches",
    "Export saved queries",
    "Polish the command menu",
    "Release notes",
  ].map((title, i) => ({
    id: `atlas-${i}`,
    title,
    cwd,
    model,
    workspaceId: "atlas",
    backend: "dsh",
    preset: "standard",
    effort: "high",
    permission: "workspace-write",
    state: "idle",
    messageCount: messages.length,
    pinned: false,
    unread: false,
    archived: false,
    createdAt: now - (i + 1) * 3600000,
    updatedAt: now - [1, 12, 44, 90, 180, 360, 1440, 2160, 2880][i] * 60000,
  }));
  const snapshot = {
    version: "0.1.0",
    runtime: {
      connected: true,
      phase: "ready",
      profile: "nsh",
      safeMode: false,
      lastError: null,
      startupLog: [],
    },
    models,
    sessions,
    settings: {
      lang: "en",
      colorScheme: "system",
      profile: "nsh",
      defaultModel: model,
      defaultPreset: "standard",
      defaultPermission: "workspace-write",
      defaultEffort: "high",
      safeMode: false,
      chatTextSize: "medium",
      transcriptView: "standard",
      shortcuts: {},
      statusBar: {},
      sidePanel: { splitEnabled: false, open: false, ratio: 0.5, activePanel: "" },
    },
    workspaces: [{ id: "atlas", name: "Atlas", path: cwd, gitBranch: branch, order: 0 }],
    pairedComputers: [],
    folders: [],
    terminals: [],
    shells: [],
    remoteHosts: [],
    channels: [],
    skills: [],
    presets: [],
    permissions: [],
    git: {
      isRepo: true,
      branch,
      headShort: "4aec798",
      dirtyCount: files.length,
      worktrees: [],
      changedFiles: [],
      pullRequest: null,
    },
  };
  const responses: Record<string, unknown> = {
    "providers/list": { revision: 1, providers },
    "account/watch": { revision: 1, credentialsRevision: 0, state: { status: "signed-out" } },
    "account/getState": { status: "signed-out" },
    "providers/oauthList": { revision: 1, providers: [] },
    bootstrap: snapshot,
    "git/review": { root: cwd, branch, fingerprint: branch, files },
    "remote/gatewayStatus": { name: "Studio" },
    "catalog/read": {
      models,
      commands: [],
      skills: [],
      presets: [],
      errors: [],
      pending: false,
      selection: null,
    },
  };
  const backend: NativeBackendLike = {
    bootstrapJson: () => JSON.stringify(snapshot),
    // Both the app bridge and the nested Bot endpoint stay in memory.
    dispatch(action, params) {
      const value =
        action === "dsh/http"
          ? { ok: true, value: bot[JSON.parse(params).body?.endpoint] ?? null }
          : (responses[action] ?? null);
      return JSON.stringify({ ok: true, value });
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
  };
  return { backend, snapshot, now };
}

export function atlasStore(bot: Record<string, unknown> = {}) {
  const { backend, snapshot, now } = atlasScene(bot);
  const store = createDshStore(backend);
  const session = snapshot.sessions[0];
  store.activeSessionId.set(session.id);
  store.transcript.set(atlasTranscript(store.transcript(), session, messages, now));
  return store;
}

export function atlasTranscript(
  blank: TranscriptState,
  { id: sessionId, title }: { id: string; title: string },
  lines: string[],
  now: number,
): TranscriptState {
  const start = now - 120000;
  const durationMs = 18000;
  return {
    ...blank,
    sessionId,
    cwd,
    title,
    model,
    backend: "dsh",
    turns: [{ turn: 1, start, startSeq: 1, endSeq: 2, endReason: "completed", durationMs }],
    items: lines.map((text, i) => ({
      id: `message-${i}`,
      seq: i + 1,
      turn: 1,
      role: i === 0 ? ("user" as const) : ("assistant" as const),
      text,
      streaming: false,
      interrupted: false,
      isFinalAnswer: i === 1,
      feedbackMessageId: null,
      requestId: null,
      forkAtSeq: null,
      feedback: null,
      timestamp: start + i * durationMs,
      model,
      reasoning: null,
      reasoningTranslated: null,
      reasoningTokens: null,
      tools: [],
      attachments: [],
      dshUiBlocks: [],
      dshAppBlocks: [],
      inputTokens: 840,
      outputTokens: 180,
      cacheReadTokens: 720,
      durationMs,
      versionIndex: 1,
      versionCount: 1,
    })),
  };
}
