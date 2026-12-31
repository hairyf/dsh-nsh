// Portions copied and adapted from DS Bot e818174f1 (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: typed bridge and projections.
import type { DshStore } from "../../../../client/shared/app-store";
import type { JsonValue } from "../../../../client/shared/contracts/models";

import type { Goal, GoalAction } from "./goal";
import { withUploads, type Transfer } from "./uploads";
import type {
  Mode,
  ModeResult,
  Worker,
  WorkerChoice,
  WorkerChange,
  WorkerProfile,
  WorkerStep,
} from "./worker";
import { createRoomFailureReader } from "./system-session.ts";
import { mergeTeamState } from "../notice/mark-state.ts";
import { pendingItemsOf } from "../notice/pending.ts";
import type { InboxItem as HostInboxItem, TeamState } from "../notice/connection.ts";

export type Agent = {
  id: string;
  name?: string;
  sessions: string[];
  createdAt?: number;
  sectionId?: string;
};
export type Routing = {
  workMode?: "direct" | "router";
  workerModel?: string;
};
export type Member = Routing & {
  workers?: Worker[];
  avatar?: { shape?: string; color?: string; image?: string; imageRef?: string };
  color?: string;
  agentPreset?: string;
  codeMode?: string;
  engine?: string;
  appliedModel?: string;
  capabilities?: string[];
  browser?: boolean;
  parts?: string[];
  ownParts?: string[];
  cleanParts?: string[];
  memberSessions?: Record<string, string>;
  waiting?: boolean;
  blocked?: {
    code: string;
    status?: number;
    provider?: string;
    at?: number;
    roomId?: string;
    sessionId?: string;
  };
  failures?: Record<
    string,
    {
      turn?: number;
      code?: string;
      message?: string;
      status?: number;
      provider?: string;
      at?: number;
    }
  >;
  sectionId?: string;
  pinOrder?: number;
  createdAt?: number;
  lastBotAt?: number;
  latestTurn?: number;
  id: string;
  name: string;
  sessionId?: string;
  workDir?: string;
  extraDirs?: string[];
  role?: string;
  main?: boolean;
  notice?: string;
  model?: string;
  effort?: string;
  permission?: string;
  admin?: string;
  mode?: string;
  named?: boolean;
  instructions?: string;
  private?: boolean;
  preview?: string;
  hidden?: boolean;
  members?: string[];
  lastAt?: number;
  pinned?: boolean;
};
export type Approval = {
  workerId?: string;
  at?: number;
  taskId?: string;
  id: string;
  sessionId?: string;
  roomId?: string;
  botId?: string;
  tool: string;
  reason?: string;
  taskTitle?: string;
  detail?: { text?: string; code?: string };
  answerable?: boolean;
};
export type Totals = {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};
// host/usage.js uses compact indexes into owners, models and kinds.
export type TeamUsage = {
  owners: {
    key: string;
    kind: "bot" | "agent" | "room" | "other";
    id?: string;
    name?: string;
    deleted?: boolean;
  }[];
  models: { key: string; provider: string; model: string; name: string; providerName?: string }[];
  kinds: string[];
  rows: [
    hour: string,
    owner: number,
    model: number,
    kind: number,
    input: number,
    cacheRead: number,
    cacheWrite: number,
    output: number,
    calls: number,
  ][];
  now: string;
  scanning: boolean;
};
export type Usage = {
  botId?: string;
  day: Totals;
  week: Totals;
  month: Totals;
  models: (Totals & { name: string; key: string })[];
  scanning?: boolean;
};
export type MemoryEntry = { id?: string; scope: string; topic: string | null; text: string };
export type InboxItem = Omit<HostInboxItem, "at" | "ref"> &
  Partial<Pick<HostInboxItem, "at" | "ref">>;
export type Reasoning = { efforts: { id: string; name?: string }[]; defaultEffort?: string };
export type Preferences = {
  layout?: string;
  width?: number;
  flatWidth?: number;
  thinking?: boolean;
  defaultBotModel?: string;
  defaultBotPreset?: string | null;
  defaultWorkMode?: Mode;
  restHours?: number;
  workerConfig?: { defaultModel?: string; defaultEffort?: string; profiles?: WorkerProfile[] };
  enterToSend?: boolean;
  memoryReview?: boolean;
  memoryAutoRecall?: boolean;
  learning?: boolean;
};
export type WorkDetail = {
  since?: number;
  toolSince?: number;
  self?: boolean;
  tool?: string;
  said?: string;
  note?: string;
  target?: string;
  switching?: boolean;
  folder?: boolean;
  roomId?: string;
};
// The group_task ledger is part of the room snapshot, separate from goal stages
// and from scheduled runs. Only the Host creates tasks and records outcomes.
export type GroupTask = {
  id: string;
  botId: string;
  goal: string;
  status: string;
  startedAt: number;
  progress?: string;
  blocked?: { cause: string; code?: string; status?: number; at?: number };
  result?: string;
  reason?: string;
  notes?: { text: string }[];
};
export type Room = Member & { goal?: Goal; tasks?: Record<string, GroupTask> };
export type Team = Pick<
  TeamState,
  | "imageLimits"
  | "secretRequests"
  | "connectorRequests"
  | "mailRequests"
  | "computerLive"
  | "browserHolds"
  | "views"
  | "learning"
> & {
  unchanged?: boolean;
  inbox?: {
    count?: number;
    counts?: Record<InboxItem["group"], number>;
    items: InboxItem[];
  } | null;
  work?: {
    bots?: Record<string, WorkDetail>;
    workers?: Record<string, WorkDetail>;
    agents?: Record<string, WorkDetail>;
    rooms?: Record<string, (WorkDetail & { botId: string; speaking?: boolean })[]>;
    activeRooms?: string[];
    approvals?: Approval[];
    waiting?: Record<string, { bots?: string[]; rooms?: string[] }>;
    turns?: Record<string, number>;
    steered?: Record<string, number>;
  };
  workspace?: string;
  workspaceId?: string | null;
  codeModeAvailable?: boolean;
  releaseNotes?: { current: string } | null;
  memory?: boolean;
  sideChats?: Record<
    string,
    {
      id: string;
      createdAt?: number;
      entries: { id: string; question: string; answer?: string; status: string; error?: string }[];
    }[]
  >;
  activity?: Record<string, string>;
  botTails?: Record<string, Pick<Member, "lastAt" | "lastBotAt" | "latestTurn" | "preview">>;
  exchangeTurns?: Record<string, number[]>;
  sections?: { id: string; name?: string; collapsed?: boolean; color?: string }[];
  bots: Member[];
  rooms?: Room[];
  mainBotIds?: string[];
  mainBotId?: string;
  models?: {
    ref: string;
    id?: string;
    name: string;
    provider?: string;
    providerName?: string;
    needsKey?: boolean;
    reasoning?: Reasoning | null;
  }[];
  defaultModel?: string;
  prefs?: Preferences;
  permissions?: { defaultPreset?: string; options: { value: string; name: string; description?:string }[] } | null;
  agents?: Agent[];
  questions?: Record<string, Question>;
  readOnly?: string;
  revision: number;
  liveKey?: string;
  modelsKey?: string;
};
export type Question = {
  id: string;
  question: string;
  detail?: string;
  options?: { label: string }[];
  multiSelect?: boolean;
};
export type Target = Member & { kind: "bot" | "room" | "agent" };
export type FileRef = {
  name: string;
  bytes?: number;
  description?: string;
  sessionId?: string;
  attachmentId?: string;
  seq?: number;
  index?: number;
};
export type SettledQuestionData = {
  id?: string;
  question: string;
  detail?: string;
  options?: (string | { label: string })[];
};
export type RelayReplyData = {
  workers?: { id: string; title?: string }[];
  workerId?: string;
  kind?: string;
  event?: string;
  botId?: string;
  name?: string;
  color?: string;
  text?: string;
  code?: string;
  status?: number;
  idle?: boolean;
  count?: number;
  names?: string[];
};
export type Message = {
  workerId?: string;
  messageId?: string;
  color?: string;
  turn?: number;
  role?: string;
  botId?: string;
  code?: string;
  status?: number;
  via?: string;
  requestId?: string;
  imageRefs?: { attachmentId: string; mime?: string; name?: string }[];
  fileRefs?: FileRef[];
  files?: FileRef[];
  file?: FileRef;
  whole?: { file?: FileRef; length?: number };
  length?: number;
  title?: string;
  callId?: string;
  pending?: boolean;
  view?: unknown;
  views?: { id: string; title: string; view: unknown }[];
  closed?: string;
  question?: SettledQuestionData;
  questions?: SettledQuestionData[];
  handoff?: { reason?: string; note?: string; outcome?: string };
  reply?: RelayReplyData;
  answers?: {
    id?: string;
    action?: string;
    values?: {
      selected?: string[];
      inputs?: Record<string, unknown>;
      fields?: Record<string, string>;
      confirmed?: boolean;
    };
    selected?: string[];
    custom?: string;
  }[];
  tools?: { name: string; label?: string | null; ok?: boolean }[];
  ms?: number;
  live?: boolean;
  texts?: string[];
  id?: string;
  seq?: number;
  sessionId?: string;
  kind: string;
  name?: string;
  text?: string;
  event?: string;
  images?: number;
  time?: number;
};
export type Page = {
  items: Message[];
  /** Number of rows prepended by local pagination, before transcript projection. */
  earlierCount?: number;
  sessionId?: string;
  roomId?: string;
  cursor?: JsonValue;
  running?: boolean;
  speaking?: string | null;
};
export function pendingItems(team?: Team): InboxItem[] {
  if (!team) return [];
  if (Array.isArray(team.inbox?.items))
    return team.inbox.items.filter(
      (i) => typeof i?.id === "string" && ["decide", "fix", "suggest"].includes(i.group),
    );
  // mobile/src/nav/pending.ts supplies the legacy fallback. Keep host inbox IDs
  // (kind:ref) and separate tool/text fields for the NSH approval controls.
  const approvals = team.work?.approvals ?? [];
  const byId = new Map(approvals.map((a) => [a.id, a]));
  const items: InboxItem[] = pendingItemsOf(team as TeamState).map((item) => {
    const { key, summary, surface, ...source } = item;
    const approval = item.kind === "approval" && item.ref ? byId.get(item.ref) : undefined;
    return {
      ...source,
      id: item.ref ? item.kind + ":" + item.ref : key,
      ...(surface === "browser" || surface === "computer" ? { surface } : {}),
      ...(approval
        ? { tool: approval.tool, taskTitle: approval.taskTitle, text: approval.reason }
        : { text: summary }),
    };
  });
  // Older hosts can supply a session approval without a Bot owner.
  for (const a of approvals) {
    if (a.botId !== undefined || a.answerable === false) continue;
    items.push({
      ...a,
      id: "approval:" + a.id,
      kind: "approval",
      group: "decide",
      ref: a.id,
      text: a.reason,
    });
  }
  return items;
}
export function inboxTarget(item: InboxItem, targets: Target[]) {
  if (item.kind === "secret") return undefined;
  if (item.roomId) return targets.find((t) => t.kind === "room" && t.id === item.roomId);
  if (item.botId) return targets.find((t) => t.kind === "bot" && t.id === item.botId);
  return item.sessionId ? targets.find((t) => t.sessionId === item.sessionId) : undefined;
}
function memoryOwner(target: Target): Record<string, string> {
  if (target.kind === "agent") throw Error("Unsupported memory owner");
  return { [target.kind + "Id"]: target.id };
}
export function approvals(team: Team | undefined, target: Target, session = target.sessionId) {
  // mobile/src/screens/Chat.tsx: match the current part or the group that owns the work.
  const room = target.kind === "room" ? target : undefined;
  return (team?.work?.approvals ?? []).filter(
    (entry: Approval) =>
      (session !== undefined && entry.sessionId === session) ||
      (entry.roomId !== undefined && entry.roomId === room?.id),
  );
}
export function messageKey(m: Message) {
  if (m.id == null && m.seq == null) return undefined;
  return JSON.stringify([m.sessionId, m.kind, m.id ?? m.seq, m.event]);
}
// A full refresh may move the head cursor past messages we already displayed.
export function mergeHead(current: Page | undefined, next: Page): Page {
  if (
    !current ||
    current.sessionId !== next.sessionId ||
    next.cursor == null ||
    JSON.stringify(current.cursor) === JSON.stringify(next.cursor)
  )
    return next;
  const first = next.items[0] && messageKey(next.items[0]);
  if (!first) return next;
  const offset = current.items.findIndex((m) => messageKey(m) === first);
  if (offset < 0) return next;
  return {
    ...next,
    cursor: current.cursor,
    items: [...current.items.slice(0, offset), ...next.items],
  };
}
export const keyOf = (row: Target) => `${row.kind}:${row.id}`;
function conversations(team: Team): Target[] {
  return [
    ...team.bots.map((b) => ({
      ...b,
      main: team.mainBotIds?.includes(b.id) ?? (team.mainBotId ? team.mainBotId === b.id : b.main),
      kind: "bot" as const,
    })),
    ...(team.rooms ?? []).map((r) => ({ ...r, kind: "room" as const })),
  ];
}
// ds-bot/src/shared/conversation-order.js (Target is the item itself).
/** @param {unknown} value */
function activityTime(value?: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Compare explicit `pinOrder` values on pinned entries.
 * Finite numbers sort ascending ahead of entries without an explicit order.
 */
function comparePinOrder(a?: number, b?: number) {
  const aHas = typeof a === "number" && Number.isFinite(a);
  const bHas = typeof b === "number" && Number.isFinite(b);
  if (aHas && bHas) return a! - b!;
  if (aHas) return -1;
  if (bHas) return 1;
  return 0;
}

/**
 * Equal timestamps keep the input order, so ties match in the list and its shortcuts.
 * Pinned entries with an explicit `pinOrder` sort ascending ahead of unranked pinned
 * entries; when `sections` is provided, pinned entries group by section order first
 * (ungrouped ahead of sections in list order) so section-scoped `pinOrder` values never
 * interleave in flat views. Ties and unpinned entries sort by recent activity descending.
 */
function orderConversations(
  entries: Target[],
  activityOf: (entry: Target) => number | undefined,
  options: Pick<Team, "sections">,
) {
  const sections = options?.sections;
  const sectionIndex =
    Array.isArray(sections) && sections.length > 0
      ? new Map(sections.map((section, index) => [section.id, index]))
      : null;
  const bucketOf = (item: Target) => {
    if (!sectionIndex) return 0;
    const secId = item.sectionId;
    return typeof secId === "string" && sectionIndex.has(secId) ? sectionIndex.get(secId)! : -1;
  };
  return entries
    .map((entry) => ({
      entry,
      at: activityTime(activityOf(entry)) || activityTime(entry.createdAt),
    }))
    .sort((a, b) => {
      const pinnedDiff = Number(Boolean(b.entry.pinned)) - Number(Boolean(a.entry.pinned));
      if (pinnedDiff !== 0) return pinnedDiff;
      if (a.entry.pinned && b.entry.pinned) {
        const bucketDiff = bucketOf(a.entry) - bucketOf(b.entry);
        if (bucketDiff !== 0) return bucketDiff;
        const orderDiff = comparePinOrder(a.entry.pinOrder, b.entry.pinOrder);
        if (orderDiff !== 0) return orderDiff;
      }
      return b.at - a.at;
    })
    .map(({ entry }) => entry);
}

export function roster(team: Team): Target[] {
  const rows = conversations(team).filter((r) => !r.hidden);
  for (const a of team.agents ?? []) {
    rows.push({ ...a, name: a.name || a.id, sessionId: a.sessions.at(-1), kind: "agent" });
  }
  return orderConversations(rows, (row) => row.lastAt, team);
}

// mobile/src/team/mark-state.ts reads only unchanged, bots and botTails.
// Native chat and notification projections share those fields of the wire snapshot.
const mergeState = mergeTeamState as (prev: Team | null, next: Team) => Team;

export type GroupSearchLine = {
  seq?: number;
  time?: number;
  text: string;
  botId?: string;
  name?: string;
};
export type GroupSearchHit = GroupSearchLine & {
  before?: GroupSearchLine;
  after?: GroupSearchLine;
};
export type GroupSearchPage = {
  results: GroupSearchHit[];
  hasMore: boolean;
  approximate?: boolean;
};
export type SearchHit = {
  sessionId: string;
  synthetic: boolean;
  group?: boolean;
  sessionIds?: string[];
  target: Target;
  snippet: string;
  turn: number;
  role: "response" | "prompt";
  messageId?: string;
};
type OutlineEntry = {
  turn: number;
  response?: string;
  prompt?: string;
  messageId?: string;
  _synthetic?: boolean;
  promptSeq?: number;
  responseSeq?: number;
};
// ds-bot/src/client/text.js and message-jump.js
// A name can contain brackets. Generated headers end at the newline; without a
// newline, a legacy inline header still stops at its first closing bracket.
const HEADER =
  /^\[(Message from|Reply from|Work(?:\s+#W\d+)?(?:\s+from|\s+completed\s+by|\s+cancelled\s+by|\s+·)|Note from|Stopped by|Waiting given up|Group chat|Group post from|Bot team setup|Handoff · part|Secret card)(?:[^\r\n]*\]\r?\n|[^\]\r\n]*\])/;
export const currentPart = (bot: Pick<Member, "sessionId" | "id">) => bot.sessionId ?? bot.id;
const stripHeader = (text: string) => text.replace(HEADER, "");
export const stripLongNote = (text: string) =>
  text.replace(/^\[A long message: \d+ characters\.[^\]\n]*\]\r?\n/, "");

// DS Bot a6b1ddc mobile/chat/settled.ts. Either header may wrap the other.
export function cleanVoiceText(text: string, longNote: boolean) {
  const body = longNote ? stripLongNote(text) : text;
  const clean = body.replace(/^\[Live voice · [^\r\n]*\]\r?\n/, "");
  return longNote ? stripLongNote(clean) : clean;
}

export const sessionEventMessageId = (seq?: number) =>
  Number.isInteger(seq) ? `event:${seq}` : undefined;

// ds-bot/src/client/avatar-refs.js, scoped to this device API instance.
// Client-side cache for avatar photos returned by reference (`avatars: 'ref'`).
// State polls carry a short content hash (`imageRef`) instead of multi-MB data URLs;
// missing refs are fetched once via `avatar`, cached by ref, restored onto each entry's
// `avatar.image` with `imageRef` stripped, and evicted once no Bot or group uses them.

function stripRef(avatar: NonNullable<Member["avatar"]>, image?: string) {
  const { imageRef: _drop, ...rest } = avatar;
  return typeof image === "string" ? { ...rest, image } : rest;
}

type AvatarResult = { status: "ok"; ref: string; image: string } | { status: "error" | "empty" };
function createAvatarRefCache(
  call: (
    endpoint: string,
    payload: Record<string, string>,
  ) => Promise<{ ref?: string | null; image: string | null }>,
) {
  const cache = new Map<string, string>();
  const inflight = new Map<string, Promise<AvatarResult>>();
  const ownerImage = new Map<string, string>();
  let latestGen = 0;
  let latestLiveRefs = new Set<string>();

  const fetchRef = (ref: string, payload: Record<string, string>) => {
    let job = inflight.get(ref);
    if (job === undefined) {
      job = Promise.resolve()
        .then(() => call("avatar", payload))
        .then((reply): AvatarResult => {
          if (typeof reply?.image === "string") {
            const actual = typeof reply?.ref === "string" && reply.ref !== "" ? reply.ref : ref;
            if (latestLiveRefs.has(actual) || latestLiveRefs.has(ref)) {
              cache.set(actual, reply.image);
            }
            return { status: "ok", ref: actual, image: reply.image };
          }
          if (reply !== null && typeof reply === "object" && reply.image === null) {
            return { status: "empty" };
          }
          return { status: "error" };
        })
        .catch((): AvatarResult => ({ status: "error" }))
        .finally(() => {
          inflight.delete(ref);
        });
      inflight.set(ref, job);
    }
    return job;
  };

  /**
   * Resolve all `imageRef` entries on a full `state` payload in place-free fashion.
   * Entries that already carry inline `avatar.image` without `imageRef` stay untouched.
   * Returns `{ state, incomplete }` so callers can retry transient fetch failures
   * without losing previously displayed photos or misinterpreting authoritative empties.
   */
  async function hydrate(value: Team, prev?: Team) {
    if (value === null || typeof value !== "object") return { state: value, incomplete: false };
    const bots = Array.isArray(value.bots) ? value.bots : null;
    const rooms = Array.isArray(value.rooms) ? value.rooms : null;
    if (bots === null && rooms === null) return { state: value, incomplete: false };

    const gen = ++latestGen;
    const liveRefs = new Set<string>();
    const liveOwners = new Set<string>();
    const missing = new Map<string, Record<string, string>>();
    const collect = (entries: Member[] | null, key: string, kind: string) => {
      if (entries === null) return;
      for (const entry of entries) {
        if (entry?.id !== undefined) liveOwners.add(`${kind}:${entry.id}`);
        const ref = entry?.avatar?.imageRef;
        if (typeof ref !== "string" || ref === "") continue;
        liveRefs.add(ref);
        if (!cache.has(ref) && !missing.has(ref)) {
          missing.set(ref, { [key]: entry.id, ref });
        }
      }
    };
    collect(bots, "botId", "bot");
    collect(rooms, "roomId", "room");
    latestLiveRefs = liveRefs;

    const fetched = new Set<string>();
    const results = new Map<string, AvatarResult>();
    if (missing.size > 0) {
      await Promise.all(
        [...missing.entries()].map(async ([ref, payload]) => {
          const result = await fetchRef(ref, payload);
          results.set(ref, result);
          if (result.status === "ok") {
            if (result.ref) fetched.add(result.ref);
          }
        }),
      );
    }

    const isLatest = gen === latestGen;
    if (isLatest) {
      // Only the latest hydrate may evict unused refs so an out-of-order slow pull
      // never drops live refs cached by a newer pull.
      for (const ref of cache.keys()) {
        if (!liveRefs.has(ref) && !fetched.has(ref)) cache.delete(ref);
      }
      for (const key of ownerImage.keys()) {
        if (!liveOwners.has(key)) ownerImage.delete(key);
      }
    }

    let incomplete = false;
    const restore = (kind: string) => (entry: Member) => {
      const ownerKey = `${kind}:${entry?.id ?? ""}`;
      const avatar = entry?.avatar;
      if (
        avatar === null ||
        typeof avatar !== "object" ||
        typeof avatar.imageRef !== "string" ||
        avatar.imageRef === ""
      ) {
        if (isLatest) {
          if (typeof avatar?.image === "string") ownerImage.set(ownerKey, avatar.image);
          else ownerImage.delete(ownerKey);
        }
        return entry;
      }
      if (typeof avatar.image === "string") {
        if (isLatest) ownerImage.set(ownerKey, avatar.image);
        return { ...entry, avatar: stripRef(avatar, avatar.image) };
      }
      const cached = cache.get(avatar.imageRef);
      if (typeof cached === "string") {
        if (isLatest) ownerImage.set(ownerKey, cached);
        return { ...entry, avatar: stripRef(avatar, cached) };
      }
      const outcome = results.get(avatar.imageRef);
      if (outcome?.status === "ok") {
        if (isLatest) ownerImage.set(ownerKey, outcome.image);
        return { ...entry, avatar: stripRef(avatar, outcome.image) };
      }
      if (outcome?.status === "empty") {
        if (isLatest) ownerImage.delete(ownerKey);
        return { ...entry, avatar: stripRef(avatar, undefined) };
      }
      incomplete = true;
      return {
        ...entry,
        avatar: stripRef(
          avatar,
          ownerImage.get(ownerKey) ??
            (kind === "bot" ? prev?.bots : prev?.rooms)?.find((row) => row.id === entry.id)?.avatar
              ?.image,
        ),
      };
    };

    return {
      state: {
        ...value,
        ...(bots !== null ? { bots: bots.map(restore("bot")) } : {}),
        ...(rooms !== null ? { rooms: rooms.map(restore("room")) } : {}),
      },
      incomplete,
    };
  }

  return { hydrate };
}

export function botApi(
  store: Pick<DshStore, "requestAsync"> & Partial<Pick<DshStore, "deviceScope" | "pairedComputers" | "workspaces">>,
) {
  async function call<T>(endpoint: string, payload: JsonValue) {
    const result = await store.requestAsync<
      | { ok: true; value: T }
      | { ok: false; error: { message: string; code?: string; details?: JsonValue } }
    >("dsh/http", { method: "POST", path: "/api/bot", body: { endpoint, payload } });
    if (result?.ok !== true) {
      const error = result?.error;
      throw Object.assign(new Error(error?.message || "Invalid DS Bot response"), {
        code: error?.code,
        details: error?.details,
      });
    }
    return result.value;
  }
  const avatarRefs = createAvatarRefCache(call);
  const withRoomFailures = createRoomFailureReader(call);
  let avatarIncomplete = false;
  let pulls = 0;
  let applied: { order: number; result: Promise<Team> } | undefined;
  async function resolveState(reply: Team, order: number, prev?: Team): Promise<Team> {
    if (reply?.unchanged && prev) return mergeState(prev, reply);
    if (!Array.isArray(reply?.bots)) throw new Error("Invalid DS Bot team");
    const { state: hydrated, incomplete } = await avatarRefs.hydrate(reply, prev);
    if (applied && order < applied.order) return applied.result;
    avatarIncomplete = incomplete;
    return mergeState(prev ?? null, hydrated);
  }
  return {
    call,
    // client/palette.js reads current-part projections, not full message logs.
    // DSH session/list only has summary keys; session/projections carries turnOutline.
    async search(team: Team, query: string, cancelled = () => false): Promise<SearchHit[]> {
      const wanted = query.trim().toLowerCase();
      if (wanted.length < 2) return [];
      const hits: SearchHit[] = [];
      for (const target of conversations(team)) {
        if (cancelled()) return [];
        const id = currentPart(target);
        const projection = await store.requestAsync<{
          values: { turnOutline?: OutlineEntry[] };
        } | null>("dsh/rpc", {
          method: "session/projections",
          args: { request: { sessionId: id } },
        });
        if (cancelled()) return [];
        const outline = projection?.values?.turnOutline;
        if (!Array.isArray(outline)) continue;
        const hidden = team.exchangeTurns?.[id] ?? [];
        for (let index = outline.length - 1; index >= 0 && hits.length < 30; index -= 1) {
          const entry = outline[index];
          if (hidden.includes(entry.turn)) continue;
          for (const role of ["response", "prompt"] as const) {
            const raw = stripHeader(entry[role] ?? "");
            const text = (role === "prompt" ? cleanVoiceText(raw, true) : raw)
              .replace(/\s+/g, " ")
              .trim();
            const at = text.toLowerCase().indexOf(wanted);
            if (at < 0) continue;
            const from = Math.max(0, at - 24);
            const synthetic = entry._synthetic === true;
            const messageId =
              target.kind === "room"
                ? role === "response"
                  ? entry.messageId
                  : undefined
                : synthetic
                  ? sessionEventMessageId(entry[`${role}Seq`])
                  : undefined;
            hits.push({
              target,
              sessionId: id,
              turn: entry.turn,
              snippet: (from > 0 ? "…" : "") + text.slice(from, at + wanted.length + 60),
              synthetic,
              role,
              ...(messageId ? { messageId } : {}),
              ...(target.kind === "room"
                ? {
                    group: true,
                    sessionIds: [
                      ...new Set(
                        [target.sessionId, target.id, ...(target.ownParts ?? [])].filter(
                          (sid): sid is string => !!sid,
                        ),
                      ),
                    ],
                  }
                : {}),
            });
            break;
          }
        }

        if (hits.length === 30) break;
      }
      return hits;
    },
    async groupSearch(
      roomId: string,
      query: string,
      page: { before?: number; offset?: number } = {},
    ) {
      const result = await call<GroupSearchPage>("group-search", { roomId, query, ...page });
      if (!Array.isArray(result?.results)) throw new Error("Invalid DS Bot group search");
      return result;
    },
    async addAgent() {
      const agent = await call<Agent>("add-agent", {});
      if (!agent?.id || !Array.isArray(agent.sessions)) throw new Error("Invalid DS Bot agent");
      return agent;
    },
    unhide: (id: string) => call("set-flags", { id, hidden: false }),
    async state(prev?: Team) {
      const order = ++pulls;
      const reply = await call<Team>("state", {
        avatars: "ref",
        ...(prev && !avatarIncomplete
          ? { since: prev.revision, live: prev.liveKey ?? null, models: prev.modelsKey ?? null }
          : {}),
      });
      // client/team-core/pull.js discards stale pulls. Promise callers get the
      // winning snapshot instead of a stale value or a spurious connection error.
      if (applied && order < applied.order) return applied.result;
      applied = { order, result: resolveState(reply, order, prev) };
      return applied.result;
    },
    async chat(row: Target, cursor?: JsonValue) {
      const page = await call<Page>(row.kind === "bot" ? "chat" : `${row.kind}-chat`, {
        [row.kind + "Id"]: row.id,
        steps: true,
        ...(cursor != null ? { cursor } : {}),
      });
      if (!Array.isArray(page?.items)) throw new Error("Invalid DS Bot chat");
      return row.kind === "room" && page.roomId === row.id ? withRoomFailures(page, cursor) : page;
    },
    async send(sessionId: string, text: string, requestId: string, transfer?: Transfer) {
      async function submit(attachments?: { images: string[]; files: string[] }) {
        if ((await call("send", { sessionId, text, requestId, ...attachments })) !== true)
          throw new Error("DS Bot did not confirm delivery");
      }
      if (!transfer) return submit();
      const scope = store.deviceScope?.();
      if (!scope) throw Error("DS Bot device unavailable");
      return withUploads(call, transfer, () => scope === store.deviceScope?.(), submit);
    },
    // DS-Bot client/team-core/actions.js: goal identity is independent of the chat part.
    goalDraft: (roomId: string, text: string) => call("goal-draft", { roomId, text }),
    goalControl: (roomId: string, goalId: string, action: GoalAction, stopWork = false) =>
      call("goal-control", { roomId, goalId, action, ...(stopWork ? { stopWork: true } : {}) }),
    stop: (row: Target) =>
      call(
        row.kind === "bot" ? "stop-chat" : row.kind === "room" ? "stop-room-work" : "stop-agent",
        { [row.kind + "Id"]: row.id },
      ),
    start: (target: Target, sessionId: string) =>
      target.kind === "agent"
        ? call<{ sessionId: string }>("agent-session", { agentId: target.id })
        : call<{ sessionId: string }>("new-part", {
            botId: target.id,
            sessionId,
            manual: true,
            clean: true,
          }),
    decide: async (id: string, choice: "allow" | "reject") => {
      if ((await call("approval-answer", { id, choice })) !== true)
        throw Error("Unconfirmed approval");
    },
    teamUsage: (timeZone?: string) => call<TeamUsage>("usage", timeZone ? { timeZone } : {}),
    usage: (botId: string) => call<Usage>("usage-summary", { botId }),
    stopMember: (roomId: string, botId: string) => call("stop-member-work", { roomId, botId }),
    pin: (id: string, pinned: boolean) => call("set-flags", { id, pinned }),
    memory: (target: Target) =>
      call<{ entries: MemoryEntry[] }>("memory-view", memoryOwner(target)),
    saveMemory: (target: Target, text: string, entry?: MemoryEntry) =>
      entry
        ? call("memory-edit", {
            ...memoryOwner(target),
            scope: entry.scope,
            topic: entry.topic,
            text: entry.text,
            next: text,
          })
        : call("memory-add", { ...memoryOwner(target), scope: "own", topic: null, text }),
    main: (id: string, main: boolean) => call("set-main", { id, main }),
    update: (target: Target, patch: Record<string, JsonValue>) =>
      call(`update-${target.kind}`, { id: target.id, ...patch }),
    answer: (sessionId: string, questionId: string, selected: string[], custom: string) =>
      call("answer-question", { sessionId, questionId, answer: { selected, custom } }),
    prefs: (patch: Preferences) => call<Preferences>("set-prefs", patch),
    setAllWorkMode: (workMode: Mode) =>
      call<ModeResult>("set-all-work-mode", { workMode, changeWorkMode: true }),
    workerChange: (workerChange: WorkerChange) => call<Preferences>("set-prefs", { workerChange }),
    workerPage: (
      owner: Target,
      query: { before: { id: string; finishedAt: number } } | { workerId: string },
    ) =>
      call<Worker[]>("worker-page", {
        [owner.kind === "room" ? "roomId" : "botId"]: owner.id,
        ...query,
      }),
    startWorker: (botId: string, goal: string, requestId: string, choice: WorkerChoice) =>
      call<Worker>("worker-start", { botId, goal, requestId, ...choice }),
    inspectWorker: ({ id, botId, roomId }: Worker) =>
      call<WorkerStep[]>("worker-inspect", { botId, workerId: id, ...(roomId ? { roomId } : {}) }),
    sendWorker: ({ id, botId, roomId, revision }: Worker, message: string, requestId: string) =>
      call("worker-send", {
        botId,
        workerId: id,
        ...(roomId ? { roomId } : {}),
        revision,
        message,
        requestId,
      }),
    stopWorker: ({ id, botId, roomId, revision }: Worker) =>
      call("worker-stop", { botId, workerId: id, ...(roomId ? { roomId } : {}), revision }),
    folders: () =>
      call<{ picker?: string | null; team?: string; folders?: { path: string; title: string }[] }>(
        "folders",
        {},
      ),
    workspaces: () => store.workspaces?.() ?? [],
    pickerDevice: { deviceScope: store.deviceScope, pairedComputers: store.pairedComputers },
    listFolders: (path: string, includeHidden = false) =>
      call<{
        path: string;
        crumbs?: { name?: string; path: string }[];
        entries: { name: string; path: string }[];
        truncated?: boolean;
      }>("folder-list", { path, ...(includeHidden ? { includeHidden: true } : {}) }),
    createFolder: (path: string, name: string) => call<{ path: string }>("folder-mkdir", { path, name }),
    workspace: (path: string) => call("team-workspace", { path }),
    // host/channel.js: models invalidates the catalog and returns only modelsKey.
    // Read the fresh catalog from a full state, independently of the live roster poll.
    async modelCatalog(route?: string) {
      if (route) await call("local-agent-models", { route });
      else await call("models", {});
      const snapshot = await call<Pick<Team, "models">>("state", { avatars: "ref" });
      if (!Array.isArray(snapshot?.models)) throw Error("Invalid DS Bot model catalog");
      return snapshot.models;
    },
    async permissionCatalog() {
      const snapshot = await call<Pick<Team, "permissions">>("state", { avatars: "ref" });
      return snapshot?.permissions ?? null;
    },
    efforts: (ref: string) => call<Reasoning | null>("efforts", { ref }),
    duplicate: (id: string) => call<Member>("duplicate-bot", { id }),
    remove: (target: Target) => call(`delete-${target.kind}`, { id: target.id }),
    createDraft: (
      draft:
        | {
            name?: string;
            members: string[];
            admin: string;
            greet?: boolean;
            sectionId?: string;
            avatar?: { image?: string };
          }
        | (Routing & {
            name: string;
            avatar: { shape?: string; image?: string };
            color: string;
            model?: string;
            role?: string;
            instructions?: string;
            effort?: string | null;
            workDir?: string;
            extraDirs?: string[];
            agentPreset?: string | null;
            brief?: string;
            sectionId?: string;
          }),
    ) => call<Member>("members" in draft ? "create-room" : "create-bot", draft),
    create: (name: string, members?: string[], model?: string) =>
      members
        ? call<Member>("create-room", { name, members })
        : call<Member>("create-bot", { name, ...(model ? { model } : {}) }),
  };
}
