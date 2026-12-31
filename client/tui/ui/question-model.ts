import type { UserQuestionRequest } from "../../shared/domain-types";

export interface Answer { id: string; selected: string[]; custom?: string }
export interface Draft {
  focus: number;
  checked: number[];
  text: string;
  attached?: string;
  start: number;
  end: number;
}
export interface Batch {
  index: number;
  drafts: Draft[];
  answers: (Answer | undefined)[];
}

export const requestKey = (request: UserQuestionRequest) =>
  JSON.stringify([request.sessionId, request.clientId, request.eventId]);

export function ownsInput(key: string, sessionId: string | null, current: UserQuestionRequest | undefined,
  blocked: boolean) {
  return !blocked && !!current && current.sessionId === sessionId && requestKey(current) === key;
}

export function questionAt(request: UserQuestionRequest, index: number) {
  const item = request.questions[index];
  const kind = item.intent?.kind ?? (request.questions.length === 1 ? request.intent : "");
  const plan = kind === "plan-review";
  const explicit = kind === "approval" ||
    (request.intent === "schedule-authorization" && item.id.startsWith("dsh-go-schedule-authorization-"));
  const custom = !explicit && (plan || !item.hideCustomInput || !item.options.length);
  return { ...item, plan, custom, multiSelect: !plan && item.multiSelect };
}
type Question = ReturnType<typeof questionAt>;

export function beginBatch(request: UserQuestionRequest): Batch {
  const drafts = request.questions.map(item => {
    const selected = item.options.flatMap((option, i) => item.defaultSelected?.includes(option.label) ? [i] : []);
    return { focus: selected[0] ?? 0, checked: item.multiSelect ? selected : [], text: "", start: 0, end: 0 };
  });
  return { index: 0, drafts, answers: drafts.map(() => undefined) };
}

export function moveFocus(q: Question, draft: Draft, delta: number): Draft {
  const count = q.options.length + Number(q.custom);
  const focus = count ? (draft.focus + delta + count) % count : 0;
  return { ...draft, focus, ...(focus < q.options.length ? { start: draft.text.length, end: draft.text.length } : {}) };
}

export function toggleOption(draft: Draft, index: number): Draft {
  const checked = draft.checked.includes(index) ? draft.checked.filter(i => i !== index) : [...draft.checked, index];
  return { ...draft, focus: index, checked };
}

// Native Input owns UTF-16 offsets. Only plain arrows outside the selection
// at the edge of the answer can leave the current question.
export function canNavigate(q: Question, draft: Draft, delta: -1 | 1) {
  if (q.plan) return false;
  if (draft.focus < q.options.length) return true;
  return draft.start === draft.end && (delta < 0 ? draft.start === 0 : draft.end === draft.text.length);
}

export function changeText(q: Question, draft: Draft, text: string, caret: number): Draft {
  if (!q.custom) return draft;
  const adding = text.length > draft.text.length;
  const attached = q.plan || q.multiSelect || !text ? undefined
    : (adding && q.options[draft.focus]?.label) || draft.attached;
  return { ...draft, text, attached, start: caret, end: caret,
    focus: q.plan && adding ? q.options.length : draft.focus };
}

export const pasteLimit = 8000;
export function pasteAnswer(q: Question, draft: Draft, raw: string): Draft | "too-long" {
  if (!q.custom) return draft;
  // oxlint-disable-next-line no-control-regex -- OSC sequences end in BEL or ST.
  const text = raw.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/gu, "")
    // oxlint-disable-next-line no-control-regex -- accept both CSI encodings.
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/gu, "")
    .replace(/\p{Cc}/gu, " ");
  if (!text.trim()) return draft;
  if ([...text].length > pasteLimit) return "too-long";
  const input = draft.focus === q.options.length;
  const start = input ? draft.start : draft.text.length;
  const end = input ? draft.end : draft.text.length;
  return changeText(q, draft, draft.text.slice(0, start) + text + draft.text.slice(end), start + text.length);
}

function planSelection(q: Question, option?: string) {
  const intent = q.intent;
  const approve = intent?.approve ?? q.options[0]?.label;
  const approves = (label: string) => label === approve || intent?.approveAlso?.includes(label);
  const decline = intent?.decline ?? q.options.find(o => !approves(o.label))?.label;
  if (option === undefined) return { selected: decline && !approves(decline) ? [decline] : [], approving: false };
  return { selected: [option], approving: approves(option) };
}

export function answerFor(q: Question, draft: Draft): Answer | "empty" | "feedback" {
  const custom = q.custom && draft.text.trim() ? (q.secret ? draft.text : draft.text.trim()) : "";
  const option = q.options[draft.focus]?.label;
  let selected: string[];
  if (q.plan) {
    const decision = planSelection(q, option);
    if (decision.approving && custom) return "feedback";
    selected = decision.selected;
  } else if (q.multiSelect) {
    selected = q.options.filter((_, i) => draft.checked.includes(i)).map(o => o.label);
    if (!selected.length && !custom) return "empty";
  } else if (option !== undefined) selected = [option];
  else {
    if (!custom) return "empty";
    selected = draft.attached ? [draft.attached] : [];
  }
  return { id: q.id, selected, ...(custom ? { custom } : {}) };
}

// A peek is not a commit. In particular, answering the last question first
// must revisit gaps; editing the first answer must preserve the other commits.
export function commitAnswer(batch: Batch, answer: Answer): Answer[] | undefined {
  batch.answers[batch.index] = answer;
  const first = batch.answers.indexOf(undefined);
  if (first === -1) {
    // Keep the last slot open until a receipt releases the batch; a failed
    // reply may be edited, and must not be silently retried by another row.
    const answers = batch.answers.filter((item): item is Answer => item !== undefined);
    batch.answers[batch.index] = undefined;
    return answers;
  }
  const next = batch.answers.indexOf(undefined, batch.index + 1);
  batch.index = next < 0 ? first : next;
}

export function optionWindow(heights: number[], focus: number, rows: number) {
  if (!heights.length) return { start: 0, end: 0 };
  let start = Math.min(focus, heights.length - 1);
  let end = start + 1;
  let above = 0;
  let below = 0;
  const budget = rows - heights[start];
  for (;;) {
    const left = start > 0 && above + below + heights[start - 1] <= budget;
    const right = end < heights.length && above + below + heights[end] <= budget;
    if (!left && !right) return { start, end };
    if (left && (!right || above <= below)) above += heights[--start];
    else below += heights[end++];
  }
}

export async function respond(
  request: UserQuestionRequest,
  answers: Answer[] | null,
  call: (
    action: string,
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; eventId: string } | null>,
) {
  const { sessionId, clientId, eventId } = request;
  const receipt = await call("questions/respond", {
    sessionId,
    clientId,
    eventId,
    ...(answers ? { answers } : { cancel: true }),
  });
  return receipt?.ok === true && receipt.eventId === eventId;
}
