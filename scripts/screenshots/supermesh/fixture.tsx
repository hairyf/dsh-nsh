/* Supermesh README showcase fixture: dark English Overview + Atlas Ticket Board, in-memory data only. */
import { keymap, mount, signal, Scroll, View } from "nsh";
import { QueryClient, QueryClientProvider } from "nsh-query";
import type { DshStore } from "../../../client/shared/app-store";
import { bindSupermeshStore } from "../../../plugins/builtin/supermesh/app/apis";
import { colors } from "../../../plugins/builtin/supermesh/app/components/primitives";
import { bindPluginContext } from "../../../plugins/builtin/supermesh/app/config/context";
import { createTranslator } from "../../../plugins/builtin/supermesh/app/hooks/use-translation";
import { Panel } from "../../../plugins/builtin/supermesh/app/panel";
import { Ticket } from "../../../plugins/builtin/supermesh/app/pages/ticket/page";
import { createAppStore } from "../../../plugins/builtin/supermesh/app/store";
import type { ClientContext } from "../../../plugins/builtin/supermesh/app/types/context";

function queryParams(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!search) return out;
  for (const chunk of search.split("&")) {
    if (!chunk) continue;
    const eq = chunk.indexOf("=");
    const rawKey = eq >= 0 ? chunk.slice(0, eq) : chunk;
    const rawValue = eq >= 0 ? chunk.slice(eq + 1) : "";
    let key = rawKey;
    let value = rawValue;
    try {
      key = decodeURIComponent(rawKey);
    } catch {}
    try {
      value = decodeURIComponent(rawValue);
    } catch {}
    out[key] = value;
  }
  return out;
}

mount(() => {
  const now = Date.now();
  const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const ago = (secondsAgo: number) => new Date(now - secondsAgo * 1_000).toISOString();

  // ----- Channels: 2 online, 1 offline for the Listening channels card -----
  const channels = [
    {
      id: "github",
      kind: "github",
      category: "git",
      mainAgentId: "default",
      name: "GitHub",
      host: "github.com",
      enabled: true,
      createdAt: iso(60 * 24 * 30),
      configured: true,
      supported: true,
      hasCredential: true,
      status: "online",
      commitName: "Atlas Bot",
      commitEmail: "bot@atlas.dev",
      commitEmailSuggestion: "bot@atlas.dev",
      providerId: "github",
      lastDrop: null,
      accounts: [
        {
          id: "gh-atlas",
          channelId: "github",
          role: "bot",
          name: "atlas-bot",
          avatar: null,
          status: "online",
          createdAt: iso(60 * 24 * 30),
        },
      ],
    },
    {
      id: "feishu",
      kind: "feishu",
      category: "chat",
      mainAgentId: "default",
      name: "Feishu",
      host: null,
      enabled: true,
      createdAt: iso(60 * 24 * 28),
      configured: true,
      supported: true,
      hasCredential: true,
      status: "online",
      commitName: "Atlas Bot",
      commitEmail: "bot@atlas.dev",
      commitEmailSuggestion: "bot@atlas.dev",
      providerId: "feishu",
      lastDrop: null,
      accounts: [
        {
          id: "fs-atlas",
          channelId: "feishu",
          role: "bot",
          name: "Atlas Assistant",
          avatar: null,
          status: "online",
          createdAt: iso(60 * 24 * 28),
        },
      ],
    },
    {
      id: "gitlab",
      kind: "gitlab",
      category: "git",
      mainAgentId: "default",
      name: "GitLab",
      host: "gitlab.com",
      enabled: true,
      createdAt: iso(60 * 24 * 14),
      configured: false,
      supported: true,
      hasCredential: false,
      status: "offline",
      commitName: "Atlas Bot",
      commitEmail: "bot@atlas.dev",
      commitEmailSuggestion: "bot@atlas.dev",
      providerId: "gitlab",
      lastDrop: null,
      accounts: [],
    },
  ];

  // ----- Activity buckets: 24h, sum = 148, rate = 6/h, filtered = 37 -----
  const bucketValues = [
    2, 1, 1, 0, 1, 2, 2, 4, 7, 9, 12, 11, 10, 9, 10, 12, 11, 10, 9, 7, 7, 5, 4, 2,
  ];
  const triggerStats = {
    received: 148,
    rate: 6,
    filtered: 37,
    filterReasons: [
      { outcome: "filtered", reason: "unmentioned", count: 22 },
      { outcome: "filtered", reason: "chitchat", count: 15 },
    ],
    buckets: bucketValues.map((count, index) => ({
      start: iso((24 - index) * 60),
      end: iso((23 - index) * 60),
      count,
    })),
  };

  // ----- 12 Atlas tasks: 3 queued, 3 running, 2 ready, 4 done -----
  const repo = (
    kind: "api" | "web",
    ticketId: string,
    opts: {
      status: "pending" | "ready" | "merged";
      createdAt: string;
      updatedAt: string;
      branch?: string;
      prNumber?: number;
      prState?: "open" | "merged";
      ciState?: "passing";
      mergedAt?: string;
    },
  ) => {
    const repoName = kind === "api" ? "atlas-api" : "atlas-web";
    return {
      repositoryName: repoName,
      repositorySlug: `atlas-labs/${repoName}`,
      directory: `/srv/atlas/${repoName}`,
      remoteUrl: `https://github.com/atlas-labs/${repoName}.git`,
      defaultBranch: "main",
      sourceKind: "clone" as const,
      status: opts.status,
      createdAt: opts.createdAt,
      ticketId,
      updatedAt: opts.updatedAt,
      repositoryId: kind === "api" ? "repo-atlas-api" : "repo-atlas-web",
      worktreePath: opts.branch ? `/srv/atlas/.worktrees/${ticketId.toLowerCase()}` : null,
      branch: opts.branch ?? null,
      baseBranch: "main",
      prUrl: opts.prNumber
        ? `https://github.com/atlas-labs/${repoName}/pull/${opts.prNumber}`
        : null,
      prState: opts.prNumber ? (opts.prState ?? "open") : null,
      ciState: opts.prNumber ? (opts.ciState ?? "passing") : null,
      mergeMethod: opts.prState === "merged" ? "squash" : null,
      mergedAt: opts.mergedAt ?? null,
      mergeError: null,
    };
  };

  const ticket = (input: {
    id: string;
    status: "queued" | "running" | "ready" | "done";
    title: string;
    channelId: "github" | "feishu";
    createdAt: string;
    updatedAt: string;
    startedAt?: string | null;
    endedAt?: string | null;
    queuePosition?: number | null;
    needsHuman?: boolean;
    pendingAsk?: boolean;
    activeSessionId?: string | null;
    resultSummary?: string | null;
    latestReport?: { progress?: string[]; userActions?: string[] };
    repositories: ReturnType<typeof repo>[];
  }) => {
    const active = input.activeSessionId ?? null;
    const latestReport = input.latestReport
      ? {
          id: `report-${input.id}`,
          end: now,
          progress: input.latestReport.progress ?? [],
          uncertainties: [],
          userActions: input.latestReport.userActions ?? [],
        }
      : null;
    return {
      timeline: latestReport
        ? {
            available: true,
            activeTreeId: null,
            progress: [input.status === "done" || input.status === "ready" ? 1 : 0, 1],
            tasks: [],
            activeTask: null,
            latestReport,
          }
        : null,
      channelName: input.channelId === "github" ? "GitHub" : "Feishu",
      projectName: "Atlas",
      repositories: input.repositories,
      activeSessionId: active,
      activeSessionStatus: active ? "running" : null,
      latestWorkerId: active,
      latestWorkerEndedAt: input.endedAt ?? null,
      latestWorkerEndedReason: input.endedAt ? "completed" : null,
      latestWorkerReportState: input.status === "ready" || input.status === "done" ? "ready" : null,
      pendingAsk: input.pendingAsk ?? false,
      needsHuman: input.needsHuman ?? false,
      latestTriggerRef: null,
      latestTriggerKind: null,
      latestTriggerActor: null,
      latestTriggerUrl: null,
      latestThreadRef: null,
      latestThreadKind: null,
      queuePosition: input.queuePosition ?? null,
      queuePriority: null,
      id: input.id,
      mainAgentId: "default",
      projectId: "atlas",
      status: input.status,
      channelId: input.channelId,
      title: input.title,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
      description: null,
      deliveryMode: "code" as const,
      resultSummary: input.resultSummary ?? null,
      workspaceDir: "/srv/atlas",
      startedAt: input.startedAt ?? null,
      endedAt: input.endedAt ?? null,
      paused: 0,
      prepareError: null,
    };
  };

  const atlasTickets = [
    // Queued (3)
    ticket({
      id: "ATL-110",
      status: "queued",
      title: "Add Atlas SCIM endpoints",
      channelId: "github",
      createdAt: ago(248),
      updatedAt: ago(248),
      repositories: [
        repo("api", "ATL-110", {
          status: "pending",
          createdAt: ago(248),
          updatedAt: ago(248),
          branch: "feat/atlas-scim",
        }),
      ],
    }),
    ticket({
      id: "ATL-111",
      status: "queued",
      title: "Show Atlas webhook delivery logs",
      channelId: "feishu",
      createdAt: ago(534),
      updatedAt: ago(534),
      repositories: [
        repo("web", "ATL-111", {
          status: "pending",
          createdAt: ago(534),
          updatedAt: ago(534),
          branch: "feat/webhook-logs",
        }),
      ],
    }),
    ticket({
      id: "ATL-112",
      status: "queued",
      title: "Add Atlas SAML metadata endpoint",
      channelId: "github",
      createdAt: ago(791),
      updatedAt: ago(791),
      repositories: [
        repo("api", "ATL-112", {
          status: "pending",
          createdAt: ago(791),
          updatedAt: ago(791),
          branch: "feat/saml-metadata",
        }),
      ],
    }),
    // Running (3)
    ticket({
      id: "ATL-108",
      status: "running",
      title: "Dedupe Atlas webhook retries",
      channelId: "github",
      createdAt: ago(1012),
      updatedAt: ago(122),
      startedAt: ago(862),
      needsHuman: true,
      pendingAsk: true,
      activeSessionId: "sess-atlas-108",
      latestReport: { progress: ["Wired middleware; replaying fixtures"] },
      repositories: [
        repo("api", "ATL-108", {
          status: "pending",
          createdAt: ago(862),
          updatedAt: ago(122),
          branch: "feat/webhook-idempotency",
        }),
      ],
    }),
    ticket({
      id: "ATL-109",
      status: "running",
      title: "Move Atlas sessions to Redis",
      channelId: "github",
      createdAt: ago(718),
      updatedAt: ago(61),
      startedAt: ago(497),
      activeSessionId: "sess-atlas-109",
      latestReport: { progress: ["Migrating serializer; running tests"] },
      repositories: [
        repo("api", "ATL-109", {
          status: "pending",
          createdAt: ago(497),
          updatedAt: ago(61),
          branch: "feat/redis-session-store",
        }),
      ],
    }),
    ticket({
      id: "ATL-113",
      status: "running",
      title: "Tune Atlas dashboard cold start",
      channelId: "feishu",
      createdAt: ago(486),
      updatedAt: ago(39),
      startedAt: ago(313),
      activeSessionId: "sess-atlas-113",
      latestReport: { progress: ["Profiling startup; trimming query work"] },
      repositories: [
        repo("web", "ATL-113", {
          status: "pending",
          createdAt: ago(313),
          updatedAt: ago(39),
          branch: "perf/dashboard-cold-start",
        }),
      ],
    }),
    // Ready (2)
    ticket({
      id: "ATL-114",
      status: "ready",
      title: "Export Atlas audit logs",
      channelId: "github",
      createdAt: ago(2165),
      updatedAt: ago(242),
      startedAt: ago(2040),
      endedAt: ago(318),
      resultSummary:
        "Adds CSV and JSON export for Atlas audit logs with configurable retention windows.",
      latestReport: { userActions: ["48 tests passed; PR #184 ready"] },
      repositories: [
        repo("api", "ATL-114", {
          status: "ready",
          createdAt: ago(2040),
          updatedAt: ago(242),
          branch: "feat/audit-log-export",
          prNumber: 184,
          prState: "open",
          ciState: "passing",
        }),
      ],
    }),
    ticket({
      id: "ATL-115",
      status: "ready",
      title: "Polish Atlas onboarding empty states",
      channelId: "feishu",
      createdAt: ago(1740),
      updatedAt: ago(181),
      startedAt: ago(1625),
      endedAt: ago(242),
      resultSummary:
        "Polishes empty states and loading skeletons across the Atlas onboarding checklist.",
      latestReport: { userActions: ["Updated onboarding empty states"] },
      repositories: [
        repo("web", "ATL-115", {
          status: "ready",
          createdAt: ago(1625),
          updatedAt: ago(181),
          branch: "feat/onboarding-empty-states",
          prNumber: 92,
          prState: "open",
          ciState: "passing",
        }),
      ],
    }),
    // Done (4)
    ticket({
      id: "ATL-106",
      status: "done",
      title: "Add Atlas billing usage meters",
      channelId: "github",
      createdAt: ago(7712),
      updatedAt: ago(4710),
      startedAt: ago(7565),
      endedAt: ago(4710),
      latestReport: { progress: ["Merged PR #179; usage meters live"] },
      repositories: [
        repo("api", "ATL-106", {
          status: "merged",
          createdAt: ago(7565),
          updatedAt: ago(4710),
          branch: "feat/usage-meters",
          prNumber: 179,
          prState: "merged",
          mergedAt: ago(4710),
        }),
      ],
    }),
    ticket({
      id: "ATL-105",
      status: "done",
      title: "Verify Atlas SSO domains",
      channelId: "github",
      createdAt: ago(10388),
      updatedAt: ago(7698),
      startedAt: ago(10240),
      endedAt: ago(7698),
      latestReport: { progress: ["Merged PR #177; SSO checks live"] },
      repositories: [
        repo("api", "ATL-105", {
          status: "merged",
          createdAt: ago(10240),
          updatedAt: ago(7698),
          branch: "feat/sso-domain-verify",
          prNumber: 177,
          prState: "merged",
          mergedAt: ago(7698),
        }),
      ],
    }),
    ticket({
      id: "ATL-104",
      status: "done",
      title: "Cache Atlas dashboard queries",
      channelId: "feishu",
      createdAt: ago(13470),
      updatedAt: ago(10206),
      startedAt: ago(13320),
      endedAt: ago(10206),
      latestReport: { progress: ["Merged PR #88; p95 load down 38%"] },
      repositories: [
        repo("web", "ATL-104", {
          status: "merged",
          createdAt: ago(13320),
          updatedAt: ago(10206),
          branch: "feat/dashboard-query-cache",
          prNumber: 88,
          prState: "merged",
          mergedAt: ago(10206),
        }),
      ],
    }),
    ticket({
      id: "ATL-103",
      status: "done",
      title: "Rate limit Atlas public API keys",
      channelId: "github",
      createdAt: ago(16930),
      updatedAt: ago(14161),
      startedAt: ago(16780),
      endedAt: ago(14161),
      latestReport: { progress: ["Merged PR #175; API rate limits live"] },
      repositories: [
        repo("api", "ATL-103", {
          status: "merged",
          createdAt: ago(16780),
          updatedAt: ago(14161),
          branch: "feat/api-key-rate-limit",
          prNumber: 175,
          prState: "merged",
          mergedAt: ago(14161),
        }),
      ],
    }),
  ];

  const ticketCounts = {
    all: 12,
    queued: 3,
    running: 3,
    ready: 2,
    done: 4,
    cancelled: 0,
    added: 5,
    inProgress: 6,
    completed: 4,
    blocked: 2,
  };

  // ----- Overview action center: 1 pending approval ask + 1 ready result -----
  const pending = {
    pendingAsks: [
      {
        answer: null,
        id: "ask-atlas-108",
        seq: 1,
        mainAgentId: "default",
        projectId: "atlas",
        status: "pending",
        deliveryState: "sent",
        kind: "ask",
        dedupeKey: null,
        channelId: "feishu",
        targetType: "group",
        targetId: "oc_atlas_eng",
        externalMessageId: null,
        actionKind: "ask",
        actionPayload: null,
        title: null,
        message:
          "Repeated GitHub deliveries are creating duplicate Atlas tickets. Approve adding an Idempotency-Key header and a 10-minute dedupe window?",
        createdAt: iso(6),
        doneAt: null,
        closedAt: null,
        closedReason: null,
        deliveryAttempts: 1,
        deliveryError: null,
        nextRetryAt: null,
        deliveredAt: iso(6),
        readAt: iso(5),
        claimedAt: null,
        releasedAt: null,
        releaseReason: null,
        releasedTo: null,
        escalations: 0,
        lastEscalatedAt: null,
        answeredAt: null,
        answerRelayedAt: null,
        triggerId: "trig-atlas-108",
        threadId: "feishu:oc_atlas_eng:om_108",
        ticketId: "ATL-108",
        workerId: "sess-atlas-108",
        type: "manager",
        origin: "manager",
        answeredBy: null,
        replyPurpose: null,
        ticketTitle: "Dedupe Atlas webhook retries",
        projectName: "Atlas",
        approval: {
          askId: "ask-atlas-108",
          kind: "ticket",
          channelId: "feishu",
          threadId: "feishu:oc_atlas_eng:om_108",
          triggerId: "trig-atlas-108",
          scope: "group",
          chatId: "oc_atlas_eng",
          chatName: "Atlas Engineering",
          requesterId: "ou_alex",
          requesterName: "Alex Chen",
          status: "pending",
          question: "Approve creating a ticket for Atlas webhook retry idempotency?",
          title: "Approve creating a ticket for Atlas webhooks",
          summary:
            "Adds idempotency keys to Atlas webhook delivery with a 10-minute replay window.",
          createdAt: iso(6),
        },
      },
    ],
    readyResults: [
      {
        ticketId: "ATL-114",
        projectId: "atlas",
        projectName: "Atlas",
        channelId: "github",
        title: "Export Atlas audit logs",
        deliveryMode: "code",
        resultSummary:
          "Adds CSV and JSON export for Atlas audit logs with configurable retention windows.",
        resultUrl: "/api/supermesh/ticket/ATL-114/result",
        prUrl: "https://github.com/atlas-labs/atlas-api/pull/184",
        prState: "open",
        ciState: "passing",
        updatedAt: iso(4),
        repositories: [
          repo("api", "ATL-114", {
            status: "ready",
            createdAt: iso(34),
            updatedAt: iso(4),
            branch: "feat/audit-log-export",
            prNumber: 184,
            prState: "open",
            ciState: "passing",
          }),
        ],
        hasMergeError: false,
        deliverables: {
          headline:
            "Adds CSV and JSON export for Atlas audit logs with configurable retention windows.",
          highlights: [
            "Streaming export endpoint for audit events",
            "Retention windows with scheduled cleanup",
          ],
          metrics: [
            { label: "Tests", value: "48 passed", delta: "+6", tone: "good" },
            { label: "Bundle", value: "128 kB", delta: "-4.2%", tone: "good" },
          ],
          changeOverview: {
            dimensions: [
              {
                key: "api",
                label: "API",
                status: "changed",
                detail: "Export endpoints and query filters",
              },
              {
                key: "schema",
                label: "Schema",
                status: "changed",
                detail: "Retention policy fields",
              },
              {
                key: "tests",
                label: "Tests",
                status: "unchanged",
                detail: "Existing test suites stay unchanged",
              },
            ],
            modules: [
              { area: "audit", action: "added", summary: "Audit export and retention service" },
              { area: "api", action: "modified", summary: "Audit log routes" },
              { area: "db", action: "modified", summary: "Retention window migration" },
            ],
            verifications: [{ name: "vitest", status: "passed", detail: "48 tests passed" }],
            autoGenerated: true,
          },
          thumbnails: [],
          visualCount: 0,
          artifactCount: 1,
        },
      },
    ],
  };

  // ----- Panel header support data -----
  const projects = [
    {
      id: "atlas",
      createdAt: iso(60 * 24 * 40),
      updatedAt: iso(60 * 24 * 2),
      name: "Atlas",
      enabled: 1,
      isDefault: 1,
      isGroup: 0,
      orchestratorSessionId: null,
      defaultMainAgentId: "default",
      available: true,
      uiVideoDemo: false,
      session: { sessionId: null, status: "idle" },
      collection: { ok: true, reasons: [], collectedAt: iso(1) },
      repositories: [
        {
          id: "repo-atlas-api",
          projectId: "atlas",
          createdAt: iso(60 * 24 * 40),
          updatedAt: iso(60 * 24 * 2),
          name: "atlas-api",
          enabled: 1,
          standaloneProjectId: null,
          slug: "atlas-labs/atlas-api",
          workspaceId: "ws-atlas",
          directory: "/srv/atlas/atlas-api",
          remoteUrl: "https://github.com/atlas-labs/atlas-api.git",
          defaultBranch: "main",
          sourceKind: "clone",
          available: true,
        },
        {
          id: "repo-atlas-web",
          projectId: "atlas",
          createdAt: iso(60 * 24 * 40),
          updatedAt: iso(60 * 24 * 2),
          name: "atlas-web",
          enabled: 1,
          standaloneProjectId: null,
          slug: "atlas-labs/atlas-web",
          workspaceId: "ws-atlas",
          directory: "/srv/atlas/atlas-web",
          remoteUrl: "https://github.com/atlas-labs/atlas-web.git",
          defaultBranch: "main",
          sourceKind: "clone",
          available: true,
        },
      ],
    },
  ];

  const mainAgents = [
    {
      id: "default",
      name: "Atlas Main Agent",
      description: "Orchestrates Atlas engineering chats and repositories",
      isDefault: true,
      enabled: true,
      persona: "",
      orchestratorSessionId: null,
      receptionSessionId: null,
      modelOverrides: {},
      channelIds: ["github", "feishu", "gitlab"],
      createdAt: iso(60 * 24 * 40),
      updatedAt: iso(60 * 24 * 2),
    },
  ];

  const settings = {
    defaultModel: null,
    models: { reception: null, worker: null, orchestrator: null, manager: null, observer: null },
    memoryLimits: { maxEntries: 40, maxEntryChars: 200, maxTotalChars: 8000 },
    workerPreset: null,
    publicBaseUrl: null,
    administrators: ["alex"],
    inferred: "observe",
    maxWorkers: 10,
    humanReservedSlots: 1,
    backgroundLimitMinutes: 30,
    autoMerge: false,
    autoMergeMaxLines: 200,
    autoArchiveWorkers: false,
    inboxPush: true,
    uiVideoDemo: false,
    deliveryMaxAttempts: 3,
    deliveryRetryCeilingSeconds: 60,
    collectIntervalSeconds: 60,
    updatedAt: iso(10),
  };

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  const appStore = createAppStore();
  appStore.actions.setTicketViewMode("board");
  appStore.actions.setTicketFilters({ projectId: "atlas" });

  const contentWidth = signal(1128);
  const mode = signal<"overview" | "board">("overview");

  const ctx: ClientContext = {
    store: {
      sessions: () => [
        { id: "sess-atlas-108", archived: false },
        { id: "sess-atlas-109", archived: false },
        { id: "sess-atlas-113", archived: false },
      ],
      showNotice: () => {},
    } as unknown as DshStore,
    contentWidth,
    compact: () => false,
    layout: { beginNavigation: () => ({ aborted: false }) },
    uiWorkspace: { openSession: () => {} },
    navigate: () => {},
  };

  const mockStore = {
    ...ctx.store,
    async requestAsync(_method: string, args: { path?: string }) {
      const rawPath = args?.path ?? "";
      const qIndex = rawPath.indexOf("?");
      const path = qIndex >= 0 ? rawPath.slice(0, qIndex) : rawPath;
      const query = queryParams(qIndex >= 0 ? rawPath.slice(qIndex + 1) : "");
      switch (path) {
        case "/api/supermesh/channel":
          return channels;
        case "/api/supermesh/project":
          return projects;
        case "/api/supermesh/main-agent":
          return mainAgents;
        case "/api/supermesh/setting":
          return settings;
        case "/api/supermesh/ticket/count":
          return ticketCounts;
        case "/api/supermesh/ticket": {
          const status = query.status;
          const filtered = status
            ? atlasTickets.filter((item) => item.status === status)
            : atlasTickets;
          const pageSize = Number(query.pageSize ?? 30);
          const page = Number(query.page ?? 1);
          return {
            data: filtered.slice((page - 1) * pageSize, page * pageSize),
            total: filtered.length,
            page,
            pageSize,
            queue: {
              running: 2,
              capacity: 10,
              maxWorkers: 10,
              humanReservedSlots: 1,
              queued: 2,
              position: null,
              priority: null,
              humanRunning: 1,
              backgroundRunning: 1,
            },
          };
        }
        case "/api/supermesh/pending":
          return pending;
        case "/api/supermesh/trigger/stats":
          return triggerStats;
        case "/api/supermesh/status":
          return { state: "running", reason: null };
        case "/api/supermesh/delivery/blocked":
          return [];
        default:
          throw new Error(`Unexpected request: ${rawPath}`);
      }
    },
  } as unknown as DshStore;

  bindSupermeshStore(mockStore);
  bindPluginContext({
    ctx,
    t: createTranslator(() => false),
    useStore: appStore.useStore,
    actions: appStore.actions,
  });

  keymap.bind("mod+shift+b", () => mode.set("board"), { when: "always" });
  keymap.bind("mod+shift+o", () => mode.set("overview"), { when: "always" });

  return (
    <QueryClientProvider client={client}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <If
          when={mode() === "overview"}
          else={
            <Scroll style={{ flex: 1, backgroundColor: colors.background }}>
              <View
                onLayout={({ bounds }) => contentWidth.set(bounds.size.width)}
                style={{
                  width: "100%",
                  maxWidth: 1452,
                  alignSelf: "center",
                  paddingHorizontal: 25,
                  paddingTop: 22,
                  paddingBottom: 12,
                }}
              >
                <Ticket />
              </View>
            </Scroll>
          }
        >
          <Panel onContentWidth={(width) => contentWidth.set(width)} />
        </If>
      </View>
    </QueryClientProvider>
  );
});
