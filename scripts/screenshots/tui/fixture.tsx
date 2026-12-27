import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../client/shared/app-store";
import type {
  BootstrapSnapshot,
  ToolCallView,
  TranscriptItem,
} from "../../../client/shared/domain-types";
import { Shell } from "../../../client/tui/layout/shell";

const model = "deepseek-v4-pro";
const file = "src/search.ts";

function tool(seq: number, name: string, summary: string, outputPreview = ""): ToolCallView {
  return {
    callId: String(seq),
    callSeq: seq,
    resultSeq: seq + 1,
    name,
    summary,
    outputPreview,
    status: "completed",
    argsPreview: summary,
    metadata: {},
    resultMeta: null,
    diff: [],
    cardKind: "",
    durationMs: null,
    failureCode: null,
    failureName: null,
    failureReason: null,
  };
}

function message(seq: number, text: string, tools: ToolCallView[] = []): TranscriptItem {
  return {
    id: String(seq),
    seq,
    turn: 1,
    role: seq === 1 ? "user" : "assistant",
    text,
    tools,
    streaming: false,
    interrupted: false,
    isFinalAnswer: seq > 1,
    timestamp: 0,
    model,
    feedbackMessageId: null,
    requestId: null,
    forkAtSeq: null,
    feedback: null,
    reasoning: null,
    reasoningTranslated: null,
    reasoningTokens: null,
    attachments: [],
    dshUiBlocks: [],
    dshAppBlocks: [],
    inputTokens: 3240,
    outputTokens: 462,
    cacheReadTokens: 2400,
    durationMs: 8200,
    versionIndex: 1,
    versionCount: 1,
  };
}

function atlas() {
  const edit = tool(4, "edit", file);
  edit.diff.push({
    path: file,
    status: "modified",
    additions: 2,
    deletions: 1,
    lines: [
      {
        kind: "context",
        oldLine: 14,
        newLine: 14,
        text: "function matches(title: string, q: string) {",
      },
      { kind: "del", oldLine: 15, newLine: null, text: "  return title.includes(q);" },
      { kind: "add", oldLine: null, newLine: 15, text: "  const key = q.trim().toLowerCase();" },
      {
        kind: "add",
        oldLine: null,
        newLine: 16,
        text: "  return title.toLowerCase().includes(key);",
      },
      { kind: "context", oldLine: 16, newLine: 17, text: "}" },
    ],
  });
  const tests = tool(
    6,
    "bash",
    "bun test search",
    [
      "✓ matches titles regardless of case",
      "✓ trims leading and trailing spaces",
      "✓ preserves the original page title",
      "12 pass, 0 fail",
    ].join("\n"),
  );
  const answer =
    "**All 12 tests passed.** Search now ignores case and trims spaces.\n\n" +
    'Searching for `" ATLAS "` now returns the same pages as `"atlas"`. Original titles are unchanged.';
  return [
    message(1, "Make Atlas search case-insensitive, trim whitespace and run the search tests."),
    message(8, answer, [tool(2, "read", file), edit, tests]),
  ];
}

// The backend supplies defaults under runNsh's temporary DSH_HOME. No runtime,
// prompt, file or tool operation is ever dispatched to the real service.
export function launch(home: boolean) {
  mount(() => {
    const snapshot: BootstrapSnapshot = JSON.parse(
      new Backend(undefined, undefined, undefined, "tui").bootstrapJson(),
    );
    snapshot.sessions = [];
    snapshot.terminals = [];
    snapshot.pairedComputers = [];
    snapshot.workspaces = [];
    snapshot.git.branch = home ? "" : "main";
    snapshot.models = home
      ? [
          {
            id: model,
            provider: "deepseek",
            label: "DeepSeek V4 Pro",
            contextWindow: 64000,
            maxOutput: 8192,
            supportsReasoning: true,
            supportsVision: false,
            efforts: ["high"],
          },
        ]
      : [];
    Object.assign(snapshot.runtime, { connected: true, profile: "nsh", serverPort: 8765 });
    Object.assign(snapshot.settings, {
      lang: "en",
      colorScheme: "dark",
      smoothStreaming: false,
      turnUsageRow: false,
      launchpad: true,
      onboardingDone: true,
      defaultModel: model,
      defaultEffort: "high",
    });
    Object.assign(snapshot.settings.sidePanel, {
      splitEnabled: true,
      open: !home,
      activePanel: "info",
      ratio: 0.28,
    });
    Object.assign(snapshot.settings.statusBar, {
      contextBar: true,
      cache: true,
      contextUsage: true,
      cost: false,
      gitBranch: true,
      shortcutHint: true,
      compact: true,
    });
    const store = createDshStore({
      bootstrapJson: () => JSON.stringify(snapshot),
      dispatch: () => JSON.stringify({ ok: true, value: [] }),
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
    if (!home) {
      store.activeSessionId.set("atlas");
      store.transcript.update((s) => ({
        ...s,
        sessionId: "atlas",
        title: "Atlas search",
        cwd: "Atlas",
        model,
        effort: "high",
        preset: "standard",
        permission: "workspace-write",
        workingActivity: "idle",
        items: atlas(),
        context: {
          systemTokens: 4000,
          assistantTokens: 3200,
          promptTokens: 1200,
          thinkingTokens: 800,
          toolTokens: 7200,
          totalTokens: 16400,
          maxTokens: 64000,
          percent: 25.625,
        },
        metrics: {
          ...s.metrics,
          inputTokens: 3240,
          outputTokens: 462,
          cacheReadTokens: 2400,
          requestCacheHitRate: 74.074,
          cacheHitRate: 74.074,
          costUsd: 0.0029,
          costCny: 0.02,
          tpsSamples: [42, 50, 47],
          tpsCurrent: 47,
          tpsAvg: 46.3,
          tpsP95: 50,
        },
        turns: [
          { turn: 1, start: 0, startSeq: 1, endSeq: 9, endReason: "completed", durationMs: 8200 },
        ],
      }));
    }
    return <Shell store={store} />;
  });
}
