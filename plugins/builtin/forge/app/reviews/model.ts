import type { ReviewFile } from "../../../../../client/shared/contracts/models";

// Wire shapes consumed from experimental-forge and client-ui-forge's remote, 0.4.0-rc.1.
export type Translate = (zh: string, en: string) => string;
export type State = "open" | "merged" | "closed";
export type Method = "merge" | "squash" | "rebase";
export type Filter = "review-requested" | "authored" | "involved";
export const filters: Filter[] = ["review-requested", "authored", "involved"];
export const states: State[] = ["open", "merged", "closed"];
export type Repository = { host: string; owner: string; name: string };
export type Query = { repository: Repository | null; states: State[]; order: "updated" | "newest" | "oldest"; author: string | null };
export type Ref = { repository: Repository & { forge: string }; number: number };
type Failure = { code: string; message: string };
type Author = { login: string } | null;
interface Change {
  url: string;
  ref: Ref;
  title: string;
  headSha: string;
  state: State;
  draft: boolean;
  updatedAt: string;
  checksRollup: "none" | "pending" | "success" | "failure";
  reviewDecision: "approved" | "changes-requested" | "review-required" | "none";
}
export interface Summary extends Change {
  author: Author;
  createdAt: string;
  viewerRequest: { team: string | null } | null;
  viewerReview: { verdict: string; reviewedSha: string | null } | null;
}
export interface Host {
  host: string;
  forge: string;
  signIn: string | null;
  lists: Partial<Record<Filter, { items: Summary[] | null; failure: Failure | null; total: number }>>;
}
export interface ListFrame { hosts: Host[]; reading: boolean }
export interface Check { state: string; name: string; url: string | null; rerun: string | null }
export interface Reviewer { login: string; kind: string; requested: boolean; verdict: string | null; codeOwner: boolean }
export interface Snapshot extends Change {
  author: string | null;
  headBranch: string;
  baseBranch: string;
  additions: number;
  deletions: number;
  mergeability: "mergeable" | "conflicting" | "unknown";
  mergeReady: boolean;
  mergeMethods: Method[];
  autoMerge?: { enabled: boolean; method: Method | null; canEnable: boolean; canDisable: boolean; enabledBy: string | null };
  stateChanges?: ("ready" | "draft" | "close" | "reopen")[];
  branchUpdates: Method[];
  reviewers: Reviewer[];
  reviewersTruncated?: boolean;
  canRequestReviews: boolean;
  checks: Check[];
  checksTruncated: boolean;
  canRerunChecks: boolean;
  unresolvedThreads: number;
  threadsTruncated?: boolean;
  closingIssues: { number: number; title: string; url: string }[];
}
export interface DetailFrame {
  url: string;
  ref: Ref;
  snapshot: Snapshot | null;
  forge: { forge: string; label: string } | null;
  update: { failure?: Failure; fetchedAt: number } | null;
  reviewRevision: number;
}
export interface Description {
  body: string;
  labels: { name: string; color: string | null }[];
  images: Record<string, string>;
  imagesExpireAt: string | null;
  labelsTruncated: boolean;
  createdAt: string;
}
export type ActivityItem = { at: string; actor: Author } & (
  | { kind: "comment"; body: string; url: string | null }
  | { kind: "review"; body: string; verdict: string; comments: number; url: string | null }
  | { kind: "commit"; sha: string; title: string }
  | { kind: "merged" | "closed" | "reopened" | "ready-for-review" | "converted-to-draft" | "force-pushed" | "auto-merge-enabled" | "auto-merge-disabled" }
  | { kind: "review-requested"; reviewer: string | null }
  | { kind: "renamed"; from: string; to: string }
  | { kind: "other"; text: string }
);
export interface Activity { items: ActivityItem[]; truncated: boolean; viewerCanComment: boolean }
export interface Commit { sha: string; parent: string | null; title: string; author: string | null; authoredAt: string }
export type CommitRange = { from: string; to: string };
export type CommitList = { commits: Commit[]; headSha: string; truncated: boolean };

export function consecutive(commits: Commit[], anchor: string, target: string): CommitRange | null {
  const start = commits.findIndex(item => item.sha === anchor);
  const end = commits.findIndex(item => item.sha === target);
  if (start < 0 || end < 0) return { from: target, to: target };
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  for (let i = first + 1; i <= last; i++) {
    if (commits[i].parent !== commits[i - 1].sha) return null;
  }
  return { from: commits[first].sha, to: commits[last].sha };
}
export interface DiffFile {
  path: string;
  status: string;
  binary: boolean;
  oversized: boolean;
  additions: number;
  deletions: number;
  layer: string;
  hunks: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[];
}
export interface Changes { headSha: string; files: DiffFile[]; fileUrls: Record<string, string> }
export interface Comment { id: string; author: Author; body: string; pending: boolean; viewerCanEdit: boolean; viewerCanDelete: boolean }
export interface Thread {
  id: string;
  path: string;
  resolved: boolean;
  viewerCanReply: boolean;
  viewerCanResolve: boolean;
  current: { endLine: number } | null;
  original: { endLine: number } | null;
  comments: Comment[];
}
export interface ReviewData {
  headSha: string;
  threads: Thread[];
  truncated: boolean;
  viewerCanReview: boolean;
  reviewEvents: ("comment" | "approve" | "request-changes")[];
  pendingReview: { id: string; comments: number } | null;
}

export function asReviewFile(file: DiffFile): ReviewFile {
  const patch = file.hunks.map(hunk => [
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    ...hunk.lines,
  ].join("\n")).join("\n");
  return {
    path: file.path, status: file.status, patch, added: file.additions, removed: file.deletions,
    staged: false, unstaged: file.status !== "deleted", binary: file.binary, truncated: file.oversized,
  };
}

export function pastedUrl(value: string) {
  const text = value.trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return "";
  try { return new URL(text).href; }
  catch { return ""; }
}

export function summaryTime(item: Summary, order: Query["order"]) {
  return order === "updated" ? item.updatedAt : item.createdAt;
}

function matches(item: Summary, terms: string[]) {
  const repo = item.ref.repository;
  const keys = [item.title, "#" + item.ref.number, repo.owner + "/" + repo.name, repo.host, item.author?.login ?? ""];
  return terms.every(term => keys.some(key => {
    const lower = key.toLowerCase();
    if (lower.includes(term)) return true;
    const words = lower.split(/[\s._/-]+/);
    let i = 0;
    for (const word of words) if (word[0] === term[i]) i++;
    return i === term.length;
  }));
}

export function sections(hosts: Host[], order: Query["order"], direct: boolean, search: string) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return filters.flatMap(filter => {
    const lists = hosts.flatMap(host => host.lists[filter] ?? []);
    if (!lists.length) return [];
    const pending = lists.some(list => list.items === null && !list.failure);
    const available = lists.some(list => list.items !== null);
    const total = lists.reduce((n, list) => n + (list.items ? list.total : 0), 0);
    const items = lists.flatMap(list => list.items ?? []);
    const rows = items.filter(item => !(filter === "review-requested" && direct && item.viewerRequest?.team) && matches(item, terms));
    const direction = order === "oldest" ? 1 : -1;
    rows.sort((a, b) => direction * (Date.parse(summaryTime(a, order)) - Date.parse(summaryTime(b, order))));
    return [{ filter, rows, total, pending, available, omitted: total > items.length ? total - rows.length : 0 }];
  });
}

export function lifecycle(item: Change) {
  return item.state === "open" && item.draft ? "draft" : item.state;
}

function blocked(item: Change) {
  return item.checksRollup === "failure" || item.reviewDecision === "changes-requested";
}

export function summaryTone(item: Summary) {
  const state = lifecycle(item);
  return state === "open" && blocked(item) ? "blocked" : state;
}

export function overallStatus(item: Snapshot) {
  if (item.state !== "open") return "neutral";
  if (blocked(item) || item.mergeability === "conflicting") return "failure";
  const awaiting = item.reviewDecision === "review-required" ||
    (item.reviewDecision === "none" && item.reviewers.some(reviewer => reviewer.requested));
  return awaiting || item.checksRollup === "pending" ? "pending" : "success";
}

export function reviewHint(item: Summary, filter: Filter, t: Translate): { text: string; verdict?: string } | undefined {
  if (item.state !== "open") return;
  const review = item.viewerReview;
  if (review?.verdict === "changes-requested" && item.viewerRequest)
    return { text: t("待你复审", "Re-review requested"), verdict: review.verdict };
  if (item.viewerRequest?.team) return { text: t("团队 ", "Team ") + item.viewerRequest.team };
  if (review?.verdict === "approved" && review.reviewedSha === item.headSha)
    return { text: t("你已批准", "You approved"), verdict: review.verdict };
  if (item.draft) return { text: t("草稿", "Draft") };
  if (filter !== "authored") return;
  if (item.reviewDecision === "approved") return { text: t("已批准", "Approved"), verdict: item.reviewDecision };
  if (item.reviewDecision === "changes-requested") return { text: t("要求修改", "Changes requested"), verdict: item.reviewDecision };
}

export function age(date: string, now: number, t: Translate) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(date)) / 60000));
  if (!Number.isFinite(minutes)) return "";
  if (!minutes) return t("刚刚", "now");
  if (minutes < 60) return minutes + t("分钟", "m");
  if (minutes < 1440) return Math.floor(minutes / 60) + t("小时", "h");
  const days = Math.floor(minutes / 1440);
  if (days < 30) return days + t("天", "d");
  return days < 365 ? Math.floor(days / 30) + t("个月", "mo") : Math.floor(days / 365) + t("年", "y");
}

export function ago(date: string, now: number, t: Translate) {
  const elapsed = age(date, now, t);
  if (!elapsed || elapsed === t("刚刚", "now")) return elapsed;
  return elapsed + t("前", " ago");
}
