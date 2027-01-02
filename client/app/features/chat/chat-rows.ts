import type {
  ApprovalRequest, ArtifactItem, DiffFileView, JsonValue, QueuedMessage, ToolCallView,
  TranscriptItem, TranscriptState, TurnTrace, UserQuestionRequest,
} from "../../../shared/domain-types";
import { activity, reasoningText, stepSummary, workPolicy, type WorkPreferences, type WorkSummary } from "./work-policy.ts";
export { reasoningText, workPolicy, workTitle, type WorkPreferences } from "./work-policy.ts";

// The bridge sends a message together with its calls. Keep this projection
// independent of NSH: neither folding nor a draft update mutates the snapshot.
type Message = TranscriptItem & { rowKey?: string | null; noticeKind?: string };
type Tool = ToolCallView;
type Turn = Omit<TurnTrace, "turn" | "start">;
type Command = { key: string; seq: number | null; text: string; done: boolean };
type Snapshot = Pick<
  TranscriptState,
  "sessionId" | "running" | "turnError" | "approvals" | "questions"
> & {
  items: Message[]; artifacts: ArtifactItem[];
  turns?: Turn[]; commands?: Command[]; queue: QueuedMessage[]; autoAnswered?: string[];
  metrics?: Pick<TranscriptState["metrics"], "turnCount">;
};
type Receipt = { id: string; question: string; answer: string };
type Card = { type: "questions"; replies: Receipt[] } | { type: "view"; view: Record<string, JsonValue> }
  | { type: "media"; paths: string[]; status: "running" | "done" | "failed"; error?: string };
export type Call = { key: string; tool: Tool; approvals: ApprovalRequest[]; card?: Card };
type Base = { key: string; stable: boolean };
type Assistant = Base & { kind: "assistant"; item: Message; showActions: boolean; footnote?: Turn };
type ToolRow = Base & { kind: "tool"; call: Call; placement: "inline" | "rowOnly" | "cardOnly" };
type Step = Assistant | ToolRow | (Base & (
  | { kind: "group"; tools: Call[]; live: boolean }
  | { kind: "notice"; item: Message; details?: string[] }
));
export type Process = Base & WorkSummary & {
  kind: "process"; rows: ChatRow[]; collapsedRows: ChatRow[]; toolCalls: number; subagents: number; messages: number;
  live: boolean; defaultOpen: boolean; collapsible: boolean;
} & ({ scope: "turn"; trace: Turn } | { scope: "step" });
export type ChatRow = Step | Process | (Base & (
  | { kind: "user"; item: Message }
  | { kind: "peer"; tools: Call[]; earlier: Call[]; live: boolean }
  | { kind: "command"; command: Command }
  | { kind: "footnote"; trace: Turn }
  | { kind: "changes"; files: DiffFileView[] }
  | { kind: "artifacts"; files: ArtifactItem[] }
  | { kind: "approval"; request: ApprovalRequest }
  | { kind: "question"; request: UserQuestionRequest }
  | { kind: "pending"; prompt: QueuedMessage }
));

const object = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  !!value && typeof value === "object" && !Array.isArray(value);

// A receipt may be opened through either the question card or the generic
// tool details. Redact both, including truncated results that cannot parse.
function safeTool(tool: Tool): Tool {
  if (tool.name !== "ask_user_question" && tool.name !== "request_user_input") return tool;
  const questions = object(tool.metadata) && tool.metadata.questions;
  const secrets = new Set(Array.isArray(questions) ? questions.filter(object).filter(q => q.secret === true).map(q => q.id) : []);
  const publicIds = new Set(Array.isArray(questions) ? questions.filter(object).filter(q => q.secret !== true).map(q => q.id) : []);
  const hidden = object(tool.resultMeta) && (tool.resultMeta.secret === true || tool.resultMeta.sensitive === true);
  let output: JsonValue = null;
  try { output = JSON.parse(tool.outputPreview); } catch { /* Incomplete bridge preview. */ }
  const answers = object(output) && Array.isArray(output.answers) ? output.answers : [];
  if (!hidden && !secrets.size && !answers.some(a => object(a) && a.secret === true)) return tool;
  const mask = "••••••";
  const safe = answers.map(a => !object(a) ? null : hidden || a.secret === true || secrets.has(a.id) || !publicIds.has(a.id)
    ? { id: a.id, selected: [], custom: mask } : { id: a.id, selected: a.selected, custom: a.custom });
  return { ...tool, outputPreview: safe.length ? JSON.stringify({ answers: safe }) : mask,
    resultMeta: null, failureReason: null, summary: tool.name };
}

// Metadata is the input, not the result. A partial/truncated receipt is raw
// tool detail, never an answer from the user.
function toolCard(tool: Tool): Card | undefined {
  const media = object(tool.resultMeta) && tool.resultMeta["dsh-go/media"];
  if (object(media) && !(typeof media.v === "number" && media.v < 1)) {
    const paths: string[] = [];
    if (Array.isArray(media.items)) for (const file of media.items) {
      if (object(file) && typeof file.path === "string" && file.path) paths.push(file.path);
    }
    const status = media.status === "running" || media.status === "failed" ? media.status : "done";
    if (paths.length || (status !== "done" && (media.kind === "image" || media.kind === "video"))) {
      const error = object(media.error) && (media.error.text || media.error.code);
      return { type: "media", paths, status, error: typeof error === "string" ? error : undefined };
    }
  }
  if (tool.status !== "done") return;
  const view = object(tool.resultMeta) && tool.resultMeta["dsh-go/view"];
  if (object(view) && typeof view.type === "string" && view.type) return { type: "view", view };
  if (tool.name !== "ask_user_question" || !object(tool.metadata)) return;
  const questions = tool.metadata.questions;
  if (!Array.isArray(questions)) return;
  let output: JsonValue;
  try { output = JSON.parse(tool.outputPreview); } catch { return; }
  if (!object(output) || !Array.isArray(output.answers) || !output.answers.length) return;
  const labels = new Map<string, string>();
  for (const q of questions) {
    if (!object(q) || typeof q.id !== "string" || !q.id || labels.has(q.id) ||
        typeof q.question !== "string" || !q.question.trim()) return;
    labels.set(q.id, typeof q.header === "string" && q.header.trim() ? q.header : q.question);
  }
  const replies: Receipt[] = [];
  for (const a of output.answers) {
    if (!object(a) || typeof a.id !== "string" || !labels.has(a.id) || !Array.isArray(a.selected) ||
        a.selected.some(v => typeof v !== "string" || !v.trim()) || (a.custom != null && typeof a.custom !== "string")) return;
    const answer = [...a.selected, ...(a.custom?.trim() ? [a.custom] : [])].join("\n");
    if (!answer) return;
    replies.push({ id: a.id, question: labels.get(a.id)!, answer });
    labels.delete(a.id);
  }
  return { type: "questions", replies };
}

const peer = (call: Call) => !call.approvals.length && call.tool.name.startsWith("peers") && call.tool.name !== "peers_work";
const hasReasoning = (m: Message) => !!(reasoningText(m.reasoning ?? "").trim() || reasoningText(m.reasoningTranslated ?? "").trim());
const hasReasoningCount = (m: Message) => (m.reasoningTokens ?? 0) > 0;
const hasBody = (m: Message) => !!(m.text.trim() || m.attachments.length || m.dshUiBlocks.length || m.dshAppBlocks.length || m.interrupted);
const assistant = (item: Message): Assistant => ({ kind: "assistant", key: item.rowKey ?? item.id,
  stable: !item.streaming, item: item.tools.length ? { ...item, tools: [] } : item, showActions: false });

type Policy = ReturnType<typeof workPolicy>;
function countCalls(calls: Call[]) {
  const subagents = calls.filter(c => activity(c.tool.name) === "subagents").length;
  return { toolCalls: calls.length - subagents, subagents };
}

function splitReply(row: Assistant): [Assistant, Assistant] {
  const reasoning = assistant({ ...row.item, id: `${row.item.id}#r`, rowKey: `${row.key}#r`, text: "", attachments: [],
    dshUiBlocks: [], dshAppBlocks: [], isFinalAnswer: false, interrupted: false });
  const reply = { ...row, item: { ...row.item, reasoning: null, reasoningTranslated: null, reasoningTokens: null } };
  return [reasoning, reply];
}

// A reply ends the current step run. Its reasoning belongs to the run,
// including when both were delivered in a single final assistant message.
function steps(piece: ChatRow[], group: boolean, live: boolean, policy: Policy) {
  if (!group) return piece;
  const rows: ChatRow[] = [];
  let run: ChatRow[] = [];
  function flush(open = false) {
    const first = run[0];
    if (!first) return;
    const calls = run.flatMap(r => r.kind === "tool" ? [r.call] : []);
    rows.push({ kind: "process", scope: "step", key: `sp:${first.key}`, stable: !open, live: open,
      rows: run, collapsedRows: [], defaultOpen: false, collapsible: true, messages: 0,
      ...countCalls(calls), ...stepSummary(run, open, policy.liveProcessDetail) });
    run = [];
  }
  for (const row of piece) {
    if (row.kind === "assistant" && hasReasoning(row.item)) {
      // Keep the leading reasoning key stable when the first reply token
      // arrives, so opening a streaming group survives the step settling.
      const [reasoning, reply] = splitReply(row);
      run.push(reasoning);
      if (!hasBody(row.item)) continue;
      flush();
      rows.push(reply);
    } else if (row.kind === "tool" && !row.call.approvals.length) {
      if (!row.call.card) { run.push(row); continue; }
      run.push({ ...row, placement: "rowOnly" });
      flush();
      rows.push({ ...row, placement: "cardOnly" });
    } else if (row.kind === "notice" && row.item.noticeKind === "context") run.push(row);
    else { flush(); rows.push(row); }
  }
  flush(live);
  return rows;
}

function projectTurn(piece: ChatRow[], calls: Call[], done: Turn | undefined, live: boolean, deferred: boolean, policy: Policy) {
  const grouped = policy.stepGrouping === "collapsed" || (policy.stepGrouping === "history" && !!done && !deferred);
  const rows = steps(piece, grouped, live, policy);
  if (!done || !rows.length) return rows;
  const replies = rows.filter((r): r is Assistant => r.kind === "assistant" && hasBody(r.item));
  const explicit = replies.filter(r => r.item.isFinalAnswer);
  const last = rows.findLast(r => r.kind === "assistant" || r.kind === "tool" || r.kind === "peer" || r.kind === "process");
  const answer = explicit.at(-1) ?? (last?.kind === "assistant" && hasBody(last.item) ? last : undefined);
  if (answer) { answer.showActions = true; answer.footnote = done; }
  else if (replies.length) replies[replies.length - 1].showActions = true;
  const messages = replies.length - explicit.length - (!explicit.length && answer ? 1 : 0);
  const key = `tp${done.startSeq}`;
  const header: Process = { kind: "process", scope: "turn", key, stable: true, trace: done, live: false,
    activity: "thinking", categories: [], detail: "", messages, ...countCalls(calls),
    rows: [], collapsedRows: [], defaultOpen: true, collapsible: false };
  if (!policy.foldCompletedTurns || ["aborted", "interrupted", "error"].includes(done.endReason ?? "") || rows.some(r => r.kind === "user") ||
      calls.some(c => c.approvals.length)) return [header, ...rows];

  // Keep the final reply and its trailing notices outside the turn control.
  // Explicit earlier answers still survive a late tool or a provider retry.
  let end = answer && answer === last ? rows.indexOf(answer) : rows.length;
  if (answer && end < rows.length && hasReasoning(answer.item)) {
    rows.splice(end, 1, ...splitReply(answer));
    end++;
  }
  const body = rows.slice(0, end);
  const kept: ChatRow[] = [];
  for (const row of body) {
    if (row.kind === "process") continue;
    if (row.kind === "tool") {
      if (row.call.card) kept.push({ ...row, placement: "cardOnly" });
    } else if (row.kind === "assistant") {
      if (hasBody(row.item) && (policy.foldedReplies === "all" || row.item.isFinalAnswer || row.item.dshUiBlocks.length || row.item.dshAppBlocks.length)) {
        kept.push(hasReasoning(row.item) ? { ...row, item: { ...row.item, reasoning: null, reasoningTranslated: null, reasoningTokens: null } } : row);
      }
    } else kept.push(row);
  }
  if (kept.length === body.length && !body.some(r => (r.kind === "assistant" && hasReasoning(r.item)) ||
      (r.kind === "tool" && r.placement !== "cardOnly"))) return [header, ...rows];
  header.collapsible = true;
  header.defaultOpen = deferred;
  header.rows = body;
  header.collapsedRows = kept;
  return [header, ...rows.slice(end)];
}

function changes(tools: Call[]): ChatRow | undefined {
  const files = new Map<string, DiffFileView>();
  let anchor: string | undefined;
  for (const { tool } of tools) {
    if (tool.status !== "done") continue;
    for (const file of tool.diff) {
      anchor ??= tool.callId;
      const prior = files.get(file.path);
      if (!prior) files.set(file.path, { ...file, lines: file.lines.slice() });
      else {
        prior.additions += file.additions;
        prior.deletions += file.deletions;
        prior.lines.push(...file.lines);
      }
    }
  }
  if (anchor != null) return { kind: "changes", key: `chg${anchor}`, stable: false, files: Array.from(files.values()) };
}

// Older snapshots expose only the turn ordinal. Never use the next user bubble
// as an end marker: a steer can be inside the same running turn.
function ordinalTurns(state: Snapshot) {
  const turns = new Map<number, Turn>();
  const last = state.metrics?.turnCount || state.items.at(-1)?.turn;
  for (const m of state.items) {
    if (!m.turn) continue;
    const current = m.turn === last;
    const trace = turns.get(m.turn) ?? { startSeq: m.turn, endSeq: null, endReason: current && state.turnError ? "error" : "completed" };
    if (!(current && state.running) && m.role !== "user" && !m.streaming) trace.endSeq = m.seq;
    if (m.interrupted || m.noticeKind === "aborted" || m.noticeKind === "error") trace.endReason = m.noticeKind ?? "aborted";
    if (m.durationMs) trace.durationMs = m.durationMs;
    turns.set(m.turn, trace);
  }
  return turns;
}

function approvalOwners(items: Message[], approvals: ApprovalRequest[]) {
  const owners = new Map<Tool, ApprovalRequest[]>();
  if (!approvals.length) return owners;
  const calls = new Map<string, Tool[]>();
  for (const item of items) for (const tool of item.tools) {
    const list = calls.get(tool.callId) ?? [];
    list.push(tool);
    calls.set(tool.callId, list);
  }
  for (const request of approvals) {
    if (!request.callId) continue;
    const list = calls.get(request.callId) ?? [];
    const live = list.length > 1 ? list.filter(t => t.status === "running" || t.status === "awaitingApproval") : list;
    if (live.length === 1) owners.set(live[0], [...(owners.get(live[0]) ?? []), request]);
  }
  return owners;
}

// Immediate sends keep their transcript position until echoed. Held prompts
// and follow-ups belong solely to the composer, even while awaiting admission.
function inComposer(prompt: QueuedMessage) {
  return (
    !!prompt.inboxId ||
    prompt.failed ||
    prompt.mode === "queue" ||
    prompt.mode === "steer" ||
    prompt.mode === "interrupt"
  );
}

export function composerQueue(state: Pick<Snapshot, "items" | "queue">) {
  if (!state.queue?.length) return [];
  const seen = new Set(
    state.items
      .filter((item) => item.role === "user" && item.requestId)
      .map((item) => item.requestId),
  );
  return state.queue.filter((prompt) => {
    if (prompt.sourceKind !== "user" || !inComposer(prompt) || seen.has(prompt.requestId))
      return false;
    seen.add(prompt.requestId);
    return true;
  });
}

export function deriveRows(state: Snapshot, preferences: WorkPreferences = {}): ChatRow[] {
  return projectRows(state, workPolicy(preferences));
}

type Draft = { piece: ChatRow[]; index: number; start: number; length: number };

function projectRows(
  state: Snapshot,
  policy: Policy,
  remember?: (draft: Draft) => void,
): ChatRow[] {
  const { items, turns, commands = [], artifacts, running } = state;
  const ordinal = turns ? null : ordinalTurns(state);
  let draftIndex = -1;
  const rows: ChatRow[] = [];
  const approvals = new Map(state.approvals.map(a => [a.eventId, a]));
  for (const id of state.autoAnswered ?? []) approvals.delete(id);
  const owners = approvalOwners(items, Array.from(approvals.values()));
  const seen = new Set<string>(), changeKeys = new Set<string>();
  const echoed = new Set<string>();
  for (const m of items) if (m.role === "user" && m.requestId) echoed.add(m.requestId);
  let piece: ChatRow[] = [], tools: Call[] = [], turnTools: Call[] = [];
  let turn: Turn | undefined;
  let cursor = 0, nextCommand = 0, nextArtifact = 0;

  function turnAt(m: Message) {
    if (!turns) return ordinal!.get(m.turn);
    if (m.streaming) return turns.at(-1);
    while (cursor + 1 < turns.length && turns[cursor + 1].startSeq <= m.seq) cursor++;
    while (cursor > 0 && turns[cursor].startSeq > m.seq) cursor--;
    const trace = turns[cursor];
    if (trace && trace.startSeq <= m.seq && (trace.endSeq == null || trace.endSeq >= m.seq)) return trace;
  }

  // A background turn without human input is still part of the latest
  // exchange. An optimistic local send closes it before the turn echo arrives.
  const lastInput = items.findLast(m => m.role === "user");
  const latest = lastInput && (turnAt(lastInput)?.startSeq ?? lastInput.seq);
  const submitted = state.queue.some(
    (q) => q.sourceKind === "user" && !inComposer(q) && !q.slot && !echoed.has(q.requestId),
  );
  cursor = 0;

  function flushTools(live = false) {
    for (let i = 0; i < tools.length; i++) {
      const call = tools[i];
      if (peer(call)) {
        let end = i + 1;
        while (end < tools.length && peer(tools[end])) end++;
        const talk = tools.slice(i, end);
        if (talk.some(t => t.tool.name === "peers_send" || t.tool.name === "peers_wait")) {
          piece.push({ kind: "peer", key: `pt${call.key}`, tools: talk, stable: false,
            earlier: turnTools.slice(0, turnTools.indexOf(call)).filter(peer), live: live && end === tools.length });
          i = end - 1;
          continue;
        }
      }
      piece.push({ kind: "tool", key: call.key, stable: false, call, placement: "inline" });
    }
    tools = [];
  }

  function emitCommands(before?: number) {
    while (nextCommand < commands.length) {
      const command = commands[nextCommand];
      if (before != null && (command.seq == null || command.seq >= before)) break;
      flushTools();
      const target = piece.length ? piece : rows;
      target.push({ kind: "command", command, key: command.key, stable: command.done && command.seq != null });
      nextCommand++;
    }
  }

  function close(before?: number, live = false) {
    flushTools(live);
    // Commands after the last content belong outside the fold and its cards.
    let end = piece.length;
    while (end && piece[end - 1].kind === "command") end--;
    const trailing = piece.splice(end);
    const done = turn?.endSeq != null || turn?.endReason === "interrupted" ? turn : undefined;
    const deferred = !!done && policy.collapseTiming === "next-input" && !submitted && (latest == null || done.startSeq >= latest);
    const projected = projectTurn(piece, turnTools, done, live && !done, deferred, policy);
    // Capture the actual pre-grouping position: splitReply and buffered calls
    // can replace the message object and move the reply inside a step.
    if (live && !done && draftIndex >= 0)
      remember?.({ piece, index: draftIndex, start: rows.length, length: projected.length });
    rows.push(...projected);
    if (done && piece.length && !projected.some(r => (r.kind === "assistant" && r.footnote) ||
        (r.kind === "process" && r.scope === "turn" && r.rows.some(child => child.kind === "assistant" && child.footnote)))) {
      rows.push({ kind: "footnote", trace: done, key: `ft${done.startSeq}`, stable: true });
    }
    piece = [];
    if (!live || done) {
      const change = changes(turnTools);
      if (change) {
        if (changeKeys.has(change.key)) change.key += `@${turn?.startSeq ?? turnTools[0].key}`;
        changeKeys.add(change.key);
        rows.push(change);
      }
      turnTools = [];
      while (nextArtifact < artifacts.length) {
        const first = artifacts[nextArtifact];
        if (before != null && (first.endSeq == null || first.endSeq >= before)) break;
        const files = [first];
        while (++nextArtifact < artifacts.length && artifacts[nextArtifact].endSeq === first.endSeq) files.push(artifacts[nextArtifact]);
        if (rows.length) rows.push({ kind: "artifacts", key: `art${first.endSeq ?? first.id}`, files, stable: false });
      }
    }
    rows.push(...trailing);
  }

  function addTools(item: Message) {
    for (const [index, tool] of item.tools.entries()) {
      const { callSeq, callId } = tool as Tool;
      const base = tool.name === "mcp__phone__task" ? `phone-call:${item.seq}:${callId}`
        : callSeq == null ? `t${callId}` : `tool-call:${callSeq}:${callId}`;
      if (callSeq != null && seen.has(base)) continue;
      const key = seen.has(base) ? `${base}@${item.id}:${index}` : base;
      seen.add(base);
      const attached = owners.get(tool) ?? [];
      for (const request of attached) approvals.delete(request.eventId);
      const safe = safeTool(tool);
      const call = { key, tool: safe, approvals: attached, card: toolCard(safe) };
      tools.push(call);
      turnTools.push(call);
    }
  }

  for (const [index, item] of items.entries()) {
    const owner = turnAt(item);
    if (owner !== turn) {
      close((turn?.endSeq ?? item.seq - 1) + 1);
      turn = owner;
    }
    if (!item.streaming) emitCommands(item.seq);
    if (item.role === "user") {
      if (!turn) close(item.seq);
      flushTools();
      const prior = piece.findLast(r => r.kind === "assistant" && hasBody(r.item));
      if (prior?.kind === "assistant") prior.showActions = true;
      const target = piece.length ? piece : rows;
      target.push({ kind: "user", item, key: item.requestId ? `p${item.requestId}` : `u${item.seq}`, stable: true });
    } else if (item.role === "system" || item.role === "developer") {
      flushTools();
      if (item.noticeKind === "aborted" && items[index - 1]?.interrupted) continue;
      piece.push({ kind: "notice", item, key: `n${item.seq}`, stable: true });
    } else {
      // The legacy reducer buffers dispatched calls in live-<seq> until
      // the next message commits. Calls advertised by a message follow it.
      const buffered = item.id.startsWith("live-") || item.role === "tool";
      if (buffered) addTools(item);
      if (hasBody(item) || hasReasoning(item) || hasReasoningCount(item)) {
        flushTools();
        if (index === items.length - 1 && item.streaming && item.role === "assistant")
          draftIndex = piece.length;
        piece.push(assistant(item));
      }
      if (!buffered) addTools(item);
    }
  }
  close(undefined, running);
  emitCommands();
  for (const request of approvals.values()) rows.push({ kind: "approval", key: `ap${request.eventId}`, request, stable: false });
  for (const request of new Map(state.questions.map(q => [q.eventId, q])).values()) {
    rows.push({ kind: "question", key: `q${request.eventId}`, request, stable: false });
  }
  for (const prompt of state.queue) {
    if (prompt.sourceKind !== "user" || inComposer(prompt) || echoed.has(prompt.requestId))
      continue;
    echoed.add(prompt.requestId);
    rows.push({ kind: "pending", key: `p${prompt.requestId}`, prompt, stable: false });
  }
  return rows;
}

// The RPC returns fresh objects, unlike dsh-go's shared immutable history.
// A matching tail ID alone cannot rule out a history edit or a settled tool.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  // RPC arrays are dense. Avoid allocating two key lists for every empty
  // attachments, tools and blocks array on every history comparison.
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) {
    const x = (a as Record<string, unknown>)[k],
      y = (b as Record<string, unknown>)[k];
    if (!Object.hasOwn(b, k) || (x !== y && !same(x, y))) return false;
  }
  return true;
}

function sameContext(a: Snapshot, b: Snapshot) {
  return (
    a.sessionId === b.sessionId &&
    a.running === b.running &&
    a.turnError === b.turnError &&
    a.metrics?.turnCount === b.metrics?.turnCount &&
    same(a.turns, b.turns) &&
    same(a.commands, b.commands) &&
    same(a.autoAnswered, b.autoAnswered) &&
    same(a.approvals, b.approvals) &&
    same(a.questions, b.questions) &&
    same(a.queue, b.queue) &&
    same(a.artifacts, b.artifacts)
  );
}

export function createChatRowsCache() {
  let previous: Snapshot | undefined, policy: Policy | undefined;
  let rows: ChatRow[] = [];
  let draft: Draft | undefined;
  return (state: Snapshot, preferences: WorkPreferences = {}) => {
    const before = previous;
    previous = state;
    const tail = state.items.at(-1);
    const nextPolicy = workPolicy(preferences);
    if (before && policy === nextPolicy && before.items.length === state.items.length && sameContext(before, state)) {
      const last = state.items.length - 1;
      // DshUiCard uses block identity to find the source message in the store.
      const unchanged = state.items.every((m, i) => i === last ||
        (m === before.items[i] || (!m.dshUiBlocks.length && same(m, before.items[i]))));
      if (unchanged) {
        const prior = before.items[last];
        if (!tail || (!tail.dshUiBlocks.length && same(tail, prior))) return rows;
        if (
          draft &&
          tail.streaming &&
          tail.role === "assistant" &&
          prior.id === tail.id &&
          prior.turn === tail.turn &&
          prior.seq === tail.seq &&
          prior.rowKey === tail.rowKey &&
          prior.interrupted === tail.interrupted &&
          prior.noticeKind === tail.noticeKind &&
          prior.durationMs === tail.durationMs &&
          same(prior.tools, tail.tools) &&
          (hasBody(tail) || hasReasoning(tail) || hasReasoningCount(tail))
        ) {
          // Replay just the open turn. A reasoning delta can change both
          // a step summary and the following reply, without mutating either.
          const piece = draft.piece.slice();
          piece[draft.index] = assistant(tail);
          const projected = steps(piece, nextPolicy.stepGrouping === "collapsed", true, nextPolicy);
          rows = rows.slice();
          rows.splice(draft.start, draft.length, ...projected);
          draft.length = projected.length;
          return rows;
        }
      }
    }
    policy = nextPolicy;
    draft = undefined;
    rows = projectRows(state, nextPolicy, (value) => {
      draft = value;
    });
    return rows;
  };
}
