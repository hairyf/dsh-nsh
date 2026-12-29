import { keymap, mount, signal, Text, View } from "nsh";
import { compactWindow } from "../../../../../client/app/utils/geometry";
import type { DshStore } from "../../../../../client/shared/app-store";
import { forgeMeta } from "../../meta";
import { ReviewsPage } from "./index";
import type { Query, Snapshot, Summary } from "./model";

mount(() => {
  const github = signal(true);
  const panel = signal(true);
  const device = signal(1);
  const toolsMissing = signal(false);
  const trace = signal("");
  const rows = ["forge", "forge-session", "forge-github", "forge-gitlab", "forge-panel", "worktree", "worktree-ui"].map(rowId => ({
    rowId, entryId: "include:" + rowId, moduleName: "@deepseek-ai/dsh-experimental-" + rowId,
  }));
  const repository = { name: "dsh-workspace-pin", owner: "ebrontower", host: "github.com", forge: "github" };
  const url = "https://github.com/ebrontower/dsh-workspace-pin/pull/2";
  const date = new Date(Date.now() - 259200000).toISOString();
  const summary: Summary = {
    url, ref: { repository, number: 2 }, state: "open", draft: false, title: "docs: simplify README and add interactive demo GIF",
    createdAt: date, updatedAt: date, headSha: "abcdef1", author: { login: "hairyf" }, viewerRequest: null, viewerReview: null,
    reviewDecision: "none", checksRollup: "none",
  };
  const snapshot: Snapshot = {
    ...summary, author: "hairyf", stateChanges: ["draft", "close"], headBranch: "docs/minimal-readme", baseBranch: "main",
    additions: 60, deletions: 29, mergeability: "mergeable", mergeReady: true, mergeMethods: ["merge", "squash"], branchUpdates: [],
    reviewers: [], canRequestReviews: false, checks: [], checksTruncated: false, canRerunChecks: false, unresolvedThreads: 0, closingIssues: [],
  };
  let counter = 0;
  const frames = new Map<string, unknown>();
  const wait = new Map<string, () => void>();
  const transcript = { sessionId: "review", items: [], approvals: [], questions: [], queue: [], artifacts: [], turns: [], running: false,
    backend: "dsh", planMode: false, model: "model", effort: "medium", cwd: "/workspace/" + repository.name };
  let staged = "";
  type Request = {
    id: string; sessionId: string; text: string; requestId: string; method: string; active: boolean; workspaceId: string; cwd: string;
    args: {
      url: string; sessionId: string; query: Query; body: string; method: string; headSha: string; change: string;
      commits?: { to: string }; request: { event: string; body: string; headSha: string }; reviewers: { login: string }[];
    };
  };
  const store = {
    management: {
      bundles: () => [{ name: forgeMeta.packageName, enabled: true, installed: false, optional: true, availability: "installation", rows }],
      plugins: () => rows.map(row => ({ ...row, fiberPhase: "active", enabled: (row.rowId !== "forge-github" || github()) && (row.rowId !== "forge-panel" || panel()) })),
    },
    settings: () => ({ lang: "zh-CN" }), runtime: () => ({ connected: true, dshPid: device() }),
    models: () => [{ provider: "test", id: "model", label: "Model", efforts: ["medium", "high"] }],
    modelKey: () => "test/model", choiceName: (_: string, key: string) => key,
    verboseTranscript: () => false, draftGeneration: () => 1, slashContributions: () => [],
    catalogErrors: () => [], catalogPending: () => false,
    deviceScope: () => String(device()), engineReady: () => true,
    reloadSessions: () => {}, request: (action: string) => action === "sessions/requestId" ? "send-request" : "",
    workspaces: () => [{ id: "example", name: repository.name, path: "/workspace/" + repository.name },
      { id: "other", name: "Other", path: "/workspace/other" }],
    showNotice: (_: string, value: string) => trace.set(value),
    requestAsync: async (action: string, request: Request) => {
      const { id, method, args } = request;
      if (action === "sessions/create") {
        transcript.sessionId = request.workspaceId === "other" ? "other" : "review";
        transcript.cwd = request.cwd;
        return { id: transcript.sessionId };
      }
      if (action === "sessions/setPlanMode") {
        if (request.sessionId !== transcript.sessionId) throw Error("Wrong session");
        transcript.planMode = request.active;
        trace.set("plan " + request.sessionId + " " + request.active);
        return { sessionId: transcript.sessionId, planMode: request.active };
      }
      if (action === "sessions/get") return transcript;
      if (action === "sessions/prompt") {
        if (request.requestId !== "send-request" || request.sessionId !== transcript.sessionId || !request.text.includes(url) || staged !== url) throw Error("Wrong review session");
        trace.set("prompt " + request.text.split("\n").at(-1));
        return transcript;
      }
      if (action === "dsh/streamOpen") {
        const next = String(++counter);
        if (method === "forgePanel/reviewLists") {
          if (args.query.order !== "updated" || !args.query.states.includes("open")) throw Error("unexpected query");
          const list = { total: 0, failure: null, items: [] };
          if (toolsMissing()) {
            const failure = { code: "tool-missing", message: "ENOENT" };
            const hosts = ["github", "gitlab"].map((forge) => ({
              forge,
              host: forge + ".com",
              signIn: null,
              lists: { authored: { total: 0, failure, items: null } },
            }));
            frames.set(next, { reading: false, hosts });
            return next;
          }
          const items = [summary, { ...summary, title: "fix: change hover pin tooltip to 置顶工作区", url: url.slice(0, -1) + "1", ref: { ...summary.ref, number: 1 } },
            { ...summary, title: "feat(drivers): add Tauri Store driver and docs", url: "https://github.com/unjs/unstorage/pull/753",
              ref: { repository: { ...repository, name: "unstorage", owner: "unjs" }, number: 753 } }];
          frames.set(next, { reading: false, hosts: [{ host: "github.com", forge: "github", signIn: null,
            lists: { "review-requested": list, authored: { ...list, items, total: items.length }, involved: list } }] });
        } else if (method === "forgePanel/reviewChangeRequest") {
          if (args.url.includes("unknown.example")) throw Error("forgePanel/unrecognized-url");
          const detail = args.url === url ? snapshot : { ...snapshot, url: args.url, ref: { ...snapshot.ref, number: 1 }, canRequestReviews: true,
            checks: [{ name: "Build", state: "success", url: null, rerun: null }], checksRollup: "success", mergeReady: false };
          frames.set(next, { url: args.url, snapshot: detail, ref: detail.ref, update: { snapshot: detail, fetchedAt: Date.now() }, forge: { forge: "github", label: "GitHub" }, reviewRevision: 0 });
        } else throw Error(method);
        return next;
      }
      if (action === "dsh/streamRead") {
        if (!frames.has(id)) { await new Promise<void>(resolve => wait.set(id, resolve)); return { items: [] }; }
        const frame = frames.get(id);
        frames.delete(id);
        return { items: [frame] };
      }
      if (action === "dsh/streamClose") { wait.get(id)?.(); wait.delete(id); return; }
      if (action !== "dsh/rpc") throw Error(action);
      if (method === "forgePanel/reviewStage") { if (args.sessionId === transcript.sessionId) staged = args.url; return; }
      if (method === "forgePanel/requestWorktree" && args.sessionId === transcript.sessionId) { trace.set("worktree " + args.sessionId); return; }
      if (method === "forgePanel/reviewReviewerCandidates") return [{ login: "example", name: "Reviewer" }];
      if (method === "forgePanel/reviewRequestReviews") { trace.set("request " + args.reviewers[0].login); return; }
      if (method === "forgePanel/reviewDescription") return { body: "Streamline `README.md` (Chinese default) and `README.en.md` (English minimal) in a minimalist style, preserving the original plugin-market and CLI/release install instructions, and embedding a new local interactive demo GIF (`assets/demo.gif`) front and center.", createdAt: date, labels: [], images: {}, imagesExpireAt: null };
      if (method === "forgePanel/reviewActivity") return { items: [1, 2].map(index => ({ kind: "commit", title: "Commit " + index, at: date, sha: String(index), actor: null })), viewerCanComment: true };
      if (method === "forgePanel/reviewComment") { trace.set("comment " + args.body); return; }
      if (method === "forgePanel/reviewSubmit") {
        if (args.request.body === "Unknown") return { ok: false, code: "unknown", message: "Unconfirmed" };
        trace.set(["review", args.request.event, args.request.body, args.request.headSha].join(" "));
        return { ok: true, url: args.url };
      }
      if (method === "forgePanel/reviewMerge") { trace.set("merge " + args.method + " " + args.headSha); return; }
      if (method === "forgePanel/reviewChangeState") { trace.set("state " + args.change); return; }
      if (method === "forgePanel/reviewDiff") return { headSha: args.commits?.to ?? snapshot.headSha, fileUrls: {}, files: [{ path: "README.md", status: "modified", layer: "implementation", binary: false, oversized: false, additions: 1, deletions: 1,
        hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-Old", "+New"] }] }] };
      if (method === "forgePanel/reviewThreads") return { headSha: snapshot.headSha, viewerCanReview: true, threads: [], reviewEvents: ["comment", "approve"], pendingReview: null };
      if (method === "forgePanel/reviewViewed") return null;
      if (method === "forgePanel/reviewCommits") return {
        headSha: snapshot.headSha, truncated: false, commits: [
          { sha: "1", parent: null, title: "Commit 1", author: "hairyf", authoredAt: date },
          { sha: "2", parent: "1", title: "Commit 2", author: "hairyf", authoredAt: date },
          { sha: "abcdef1", parent: "missing", title: "Another branch", author: "hairyf", authoredAt: date },
        ],
      };
      throw Error(method);
    },
  } as unknown as DshStore;
  keymap.bind(
    {
      "mod+shift+m": () => {
        toolsMissing.set(true);
        device.update((old) => old + 1);
      },
      "mod+shift+g": () => github.set(!github()),
      "mod+shift+d": () => device.update((old) => old + 1),
      "mod+shift+p": () => panel.set(!panel()),
    },
    { when: "always", overFocused: true },
  );
  return <View style={{ flex: 1 }}>
    <ReviewsPage store={store} compact={compactWindow()} navigate={() => {}} openSession={id => trace.set("open " + id)} openConfiguration={() => trace.set("configure")} />
    <If when={!!trace()}><Text>{trace()}</Text></If>
  </View>;
});
