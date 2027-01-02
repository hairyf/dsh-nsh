// Portions adapted from DS Bot e818174f1 (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: map wire items to shared rows.
import type { ChatRow } from "../../../../../client/app/features/chat/chat-rows";
import type { TranscriptItem } from "../../../../../client/shared/contracts/models";
import { sessionEventMessageId, type Message, type Page, type Target } from "../../shared/api.ts";
import {
  asksUser,
  visibleWorkerReceipt,
  workerBelongsTo,
  type Worker,
} from "../../shared/worker.ts";
import { t, clockLabel, messageClock as stamp } from "../../notice/i18n.ts";
import type { MessageJump, Translate } from "../contracts";
import { systemMessage, type SystemMessage } from './system-message.ts';

import {
  cleanVoiceText,
  handoffTitleOf,
  roundEventText,
  relayReplyText,
  settledQuestionPicks,
  stripLongNote,
  stripToolCallTags,
  withLocale,
} from "./conversation-text.ts";

export type Row = Extract<ChatRow, { kind: "user" | "assistant" | "notice" }>;

// mobile/src/screens/chat/rows.ts: include room ledger IDs and per-part sessions.
// Row keys that stay the same when older pages load above or new rows arrive below,
// so the list moves rows instead of rebuilding them. A row is named by its sequence
// number or time; rows that share one are told apart by their order.
function keysOf(items: Message[]): string[] {
  const seen = new Map<string, number>()
  return items.map(item => {
    const id = item.messageId ?? item.id
    const base = id !== undefined
      ? `${item.kind}-${id}`
      : item.kind === 'view' && item.callId !== undefined
        ? `view-${item.callId}`
        : `${item.kind}-${item.seq ?? item.time ?? (item.kind === 'steps' ? `t${item.turn ?? ''}` : '')}`
    const key = JSON.stringify([item.sessionId, base])
    const count = seen.get(key) ?? 0
    seen.set(key, count + 1)
    return count === 0 ? key : `${key}#${count}`
  })
}

const validTime = (time?: number): time is number => typeof time === 'number' && time > 0 && Number.isFinite(new Date(time).getTime())
export function messageClock(time: number | undefined, translate: Translate, desktop: boolean) {
  return validTime(time)
    ? withLocale(translate("zh", "en") === "zh" ? "zh" : "en", () =>
        desktop ? clockLabel(time, Date.now(), true) : stamp(time),
      )
    : "";
}

export function cleanParts(texts: string[]) {
  return texts.map(stripToolCallTags).filter(text => text.trim() !== '');
}

// mobile/src/screens/chat/items.tsx: retain the wire-level parsing, but project
// the resulting content to host rows instead of constructing React Native views.
function content(item: Message, desktop = false) {
  const wholeFile =
    item.file?.attachmentId !== undefined
      ? item.file
      : item.whole?.file?.attachmentId !== undefined
        ? item.whole.file
        : undefined;
  const bodyTexts =
    item.texts != null && item.texts.length > 0
      ? item.texts.filter((entry) => typeof entry === "string" && entry.trim() !== "")
      : (item.text ?? "") !== ""
        ? [item.text ?? ""]
        : [];
  const joined = (
    item.kind === "bot" || item.kind === "post" ? cleanParts(bodyTexts) : bodyTexts
  ).join("\n\n");
  const bodyJoined =
    item.kind === "user"
      ? cleanVoiceText(joined, !!wholeFile)
      : wholeFile
        ? stripLongNote(joined)
        : joined;
  const source =
    item.answers != null
      ? item.answers
          .map((answer) =>
            [...(answer.selected ?? []), ...(answer.custom ? [answer.custom] : [])].join(", "),
          )
          .join("\n")
      : bodyJoined;
  if (item.kind === "steps") {
    const tools = item.tools ?? [];
    const seconds = typeof item.ms === "number" ? Math.round(item.ms / 1000) : undefined;
    return (
      (tools.length === 1
        ? t("Used {count} tool", { count: tools.length })
        : t("Used {count} tools", { count: tools.length })) +
      (seconds !== undefined && seconds > 0 ? t(" · thought for {seconds}s", { seconds }) : "")
    );
  }
  if (item.kind === "divider")
    return validTime(item.time) ? clockLabel(item.time, Date.now(), desktop) : "";
  if (item.kind === "relay" && item.reply?.kind === "worker")
    return (
      item.reply.text ||
      item.reply.workers?.map((worker) => worker.title || worker.id).join(", ") ||
      "Worker"
    );
  if (item.kind === "relay") return relayReplyText(item.reply) ?? "";
  if (item.kind === "event") {
    if (item.event === "worker") return item.text || item.workerId || "Worker";
    if (item.role === "paused")
      return t("Paused after {count} Bot relays. Waiting: {names}", {
        count: item.ms ?? 0,
        names: item.text ?? "",
      });
    const name = item.name ?? t("a Bot");
    const round = roundEventText(name, item.event, item.text, item.code, item.status);
    if (round !== undefined) return round;
    const label =
      (
        {
          request: t("asked for work"),
          reply: t("replied"),
          report: t("reported back"),
          stopped: t("stopped"),
        } as Record<string, string>
      )[item.role ?? ""] ??
      item.role ??
      "";
    return label ? t("{name} {event}", { name, event: label }) : (item.text ?? "");
  }
  if (item.kind === 'closed') {
    const badge = t(item.closed === 'replied' ? 'Answered by message' : 'Dismissed')
    const prompt = item.question?.question ?? item.title ?? ''
    return [prompt, badge].filter(Boolean).join(' · ')
  }
  if (item.kind === 'view') return item.pending ? '' : item.title || item.text || ''
  if (item.kind === 'answer') {
    let handoff = item.handoff
    if (handoff == null && (item.questions ?? []).length === 0 && (item.views ?? []).length === 0 && typeof item.text === 'string') {
      try {
        const parsed = JSON.parse(item.text) as { kind?: string; reason?: string; note?: string; outcome?: string }
        if (parsed?.kind === 'answer_to_pending_handoff' && typeof parsed.reason === 'string') {
          handoff = { reason: parsed.reason, note: parsed.note, outcome: parsed.outcome }
        }
      } catch { /* plain text fallback */ }
    }
    if (handoff != null) {
      const skipped = handoff.outcome === 'skipped'
      const returned = handoff.outcome === 'returned'
      const title = handoffTitleOf(handoff.reason)
      return [title, skipped || returned ? t(skipped ? 'Skipped' : 'Returned') : ''].filter(Boolean).join(' · ')
    }
    if (item.views?.length) return item.views.map((entry, index) => {
      const answer = item.answers?.find(candidate => candidate.id === entry.id) ?? item.answers?.[index]
      const detail = [...(answer?.values?.selected ?? []), ...Object.values(answer?.values?.fields ?? {})].join(', ')
      return [entry.title, detail || source].filter(Boolean).join('\n')
    }).join('\n')
    const questions = item.questions ?? (item.question ? [item.question] : [])
    if (questions.length) return questions.map((question, i) => {
      const answer = (item.answers ?? []).find(a => question.id !== undefined && a.id === question.id) ?? item.answers?.[i]
      const picks = settledQuestionPicks(question, answer)
      return [question.question, ...picks.map(pick => pick.letter + '. ' + pick.label)].join('\n')
    }).join('\n')
    return source
  }
  // Remote file identifiers never enter the active workspace's attachment API.
  const chips = [...(item.fileRefs ?? []), ...(item.files ?? [])].map(file => file?.name)
  if (wholeFile?.name && !chips.includes(wholeFile.name)) chips.push(wholeFile.name)
  const count = item.imageRefs?.length || item.images || 0
  return [bodyJoined, ...chips, count ? t('{count} images', { count }) : ''].filter(Boolean).join('\n\n')
}

// DSH formatQuoteText: quote every line, including blank lines and indentation.
export function quoteReply(text: string) {
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => `> ${line}`).join('\n');
}

export function chatRows(
  page: Page | undefined,
  translate: Translate,
  showSteps = false,
  desktop = false,
) {
  return withLocale(translate("zh", "en") === "zh" ? "zh" : "en", () =>
    projectRows(page, showSteps, desktop),
  );
}

function transcript(m: Message, key: string, kind: Row['kind'], text: string): TranscriptItem & { noticeKind?: string } {
  return {
      id: m.messageId ?? m.id ?? key, feedbackMessageId: null, requestId: m.requestId ?? null, forkAtSeq: null,
      interrupted: false, isFinalAnswer: kind === "assistant" && !m.live, seq: m.seq ?? 0, turn: m.turn ?? 0,
      role: kind === "notice" ? "system" : kind, text, reasoning: null, reasoningTranslated: null,
      streaming: !!m.live, tools: [], attachments: [], dshUiBlocks: [], dshAppBlocks: [],
      timestamp: validTime(m.time) ? m.time : 0,
      model: null, inputTokens: 0, outputTokens: 0, reasoningTokens: null, cacheReadTokens: 0,
      durationMs: m.ms ?? 0, feedback: null, versionIndex: 0, versionCount: 1,
      noticeKind: m.kind === "divider" ? "separator" : kind === "notice" ? "caption" : undefined,
    };
}

export const activityKey = 'ds-bot:activity';
export const activityRow: Row = { kind: 'notice', key: activityKey, stable: false,
  item: transcript({ kind: 'activity' }, activityKey, 'notice', '') };

// Only the last row of a turn owns its receipt. Pagination can put several
// sessions with the same turn number on screen together.
export function workerCards(
  projection: ReturnType<typeof chatRows>,
  target: Target,
  session: string,
) {
  const { rows, messages } = projection;
  const cards = new Map<string, Worker>();
  if (!target.workers?.length || !session) return { rows, cards };
  const anchors = new Map<string, number>();
  const turnKey = (id: string | undefined, turn: number) => JSON.stringify([id, turn]);
  rows.forEach((row, index) => {
    const item = messages.get(row.key);
    if (item?.turn != null) anchors.set(turnKey(item.sessionId ?? session, item.turn), index);
  });
  const after = new Map<number, Row[]>();
  for (const worker of target.workers) {
    if (!workerBelongsTo(target, worker) || !worker.report) continue;
    const question = asksUser(worker);
    const owner = worker.resultSessionId ?? worker.parentSessionId;
    const turn = worker.resultTurn === null ? null : (worker.resultTurn ?? worker.parentTurn);
    let index = rows.length - 1;
    if (question) {
      if (session !== (target.sessionId ?? target.id)) continue;
    } else {
      if (!visibleWorkerReceipt(worker)) continue;
      if (turn != null) {
        const anchor = anchors.get(turnKey(owner, turn));
        if (anchor === undefined) continue;
        index = anchor;
      } else if (worker.resultTurn !== null || worker.resultSessionId !== session) continue;
    }
    const key = JSON.stringify(["worker", worker.id, question ? "ask" : "result", worker.revision]);
    if (cards.has(key)) continue;
    cards.set(key, worker);
    const group = after.get(index) ?? [];
    group.push({
      key,
      kind: "notice",
      stable: false,
      item: transcript({ kind: "worker" }, key, "notice", worker.report.summary),
    });
    after.set(index, group);
  }
  if (!cards.size) return { rows, cards };
  const combined: Row[] = after.get(-1) ?? [];
  rows.forEach((row, index) => {
    combined.push(row);
    const group = after.get(index);
    if (group) combined.push(...group);
  });
  return { rows: combined, cards };
}

function toolDetails(m: Message) {
  return (m.tools ?? []).map(tool => (tool.label ? t(tool.label) : tool.name) + (tool.ok === false ? t(' — failed') : ''));
}

function projectRows(page: Page | undefined, showSteps: boolean, desktop: boolean) {
  const rows: Row[] = [], messages = new Map<string, Message>();
  const notices = new Map<string, SystemMessage>();
  // Steps carry a timestamp but are not messages. Omit them before indexing,
  // clock grouping, jump lookup and history underfill, not just in the view.
  const steps = new Map<string, { title: string; tools: string[] }>();
  const summaries = new Map<Message, Message>();
  const replies = new Map<string, Message>();
  const turnKey = (m: Message) => JSON.stringify([m.sessionId ?? page?.sessionId, m.turn]);
  let priorReply: Message | undefined;
  for (const m of page?.items ?? []) {
    if (m.kind === 'steps') {
      const reply = m.turn == null ? priorReply : replies.get(turnKey(m));
      if (reply && (m.sessionId == null || reply.sessionId === m.sessionId)) summaries.set(reply, m);
    } else if (m.kind === 'bot' || m.kind === 'post') {
      priorReply = m;
      if (m.turn != null) replies.set(turnKey(m), m);
    } else {
      priorReply = undefined;
      if (m.kind === 'divider') replies.clear();
    }
  }
  const items = (page?.items ?? []).filter(item => showSteps || item.kind !== 'steps')
    .filter((item, index, all) => !(item.kind === 'divider' && all[index + 1]?.kind === 'divider'));
  const keys = keysOf(items);
  const neighbors = new Map<string, { prev?: Message; next?: Message }>();
  let before: number | undefined;
  for (const [index, m] of items.entries()) {
    const notice = systemMessage(m);
    const text = notice?.text ?? content(m, desktop);
    if (!text.trim() && m.kind !== "divider") continue;
    const key = keys[index];
    messages.set(key, m);
    const kind = m.kind === "user" || m.kind === "answer" ? "user"
      : m.kind === "bot" || m.kind === "post" ? "assistant" : "notice";
    const item = transcript(m, key, kind, text);
    // cells.js ChatRows: the first dated entry and pauses of at least 30 minutes.
    // Render-only separators never enter the wire message map or jump targets.
    if (m.kind === 'divider') before = undefined;
    else if (validTime(m.time)) {
      if (before === undefined || m.time - before >= 30 * 60 * 1000) {
        const clockKey = `${key}:clock`,
          label = clockLabel(m.time, Date.now(), desktop);
        notices.set(clockKey, { kind: "clock", text: label });
        rows.push({
          kind: "notice",
          key: clockKey,
          stable: true,
          item: {
            ...item,
            id: clockKey,
            role: "system",
            requestId: null,
            isFinalAnswer: false,
            durationMs: 0,
            noticeKind: "caption",
            text: label,
          },
        });
      }
      before = m.time;
    }
    if (notice) notices.set(key, notice);
    const summary = summaries.get(m);
    if (summary) steps.set(key, { title: content(summary), tools: toolDetails(summary) });
    const row = { key, item, stable: !m.live };
    if (kind === "assistant") {
      const prior = rows.at(-1);
      const prev = prior?.kind === 'assistant' ? messages.get(prior.key) : undefined;
      neighbors.set(key, { prev });
      if (prev && prior) neighbors.get(prior.key)!.next = m;
      rows.push({ ...row, kind, showActions: !m.live });
    }
    else if (kind === "notice" && m.kind === "steps") {
      rows.push({ ...row, kind, details: toolDetails(m) });
    } else rows.push({ ...row, kind });
  }
  return { rows, messages, notices, neighbors, steps, sessionId: page?.sessionId };
}

// ds-bot/src/client/message-jump.js. NSH uses row keys rather than DOM nodes.
const hasMessageId = (target: MessageJump) => typeof target?.messageId === 'string' && target.messageId !== ''

export const messageJumpTarget = (sessionId: string, target: MessageJump) => (Number.isInteger(target?.turn) || hasMessageId(target))
  && !(target.group && target.synthetic && !hasMessageId(target))
  ? {
    sessionId,
    ...(Array.isArray(target?.sessionIds) && target.sessionIds.length > 0 ? { sessionIds: target.sessionIds } : {}),
    ...(Number.isInteger(target?.turn) ? { turn: target.turn } : {}),
    snippet: target.snippet,
    synthetic: target.synthetic === true,
    role: target.role,
    ...(target.group ? { group: true } : {}),
    ...(hasMessageId(target) ? { messageId: target.messageId } : {}),
  }
  : null

const normalized = (text?: string) => String(text ?? '').replace(/\s+/g, '').toLowerCase()
const rowMatchesMessageId = ([, item]: [string, Message], messageId: string) => item.messageId === messageId
  || item.id === messageId || sessionEventMessageId(item.seq) === messageId

function findMessageRow(messages: Map<string, Message>, session: string,
  {sessionId, sessionIds, turn, snippet, synthetic, role, group, messageId}: MessageJump, allowFallback = true) {
  const allowedSessions = Array.isArray(sessionIds) && sessionIds.length > 0
    ? new Set([sessionId, ...sessionIds])
    : null
  const rows = [...messages].filter(([, item]) => (messageId || synthetic || item.turn === turn)
    && ['user', 'answer', 'bot', 'post'].includes(item.kind))
    .filter((row) => {
      const rowSession = row[1].sessionId ?? session
      return allowedSessions ? allowedSessions.has(rowSession) : rowSession === sessionId
    })
  const preferred = role === undefined ? rows : rows.filter(row => (['bot', 'post'].includes(row[1].kind) ? 'response' : 'prompt') === role)
  if (messageId) return preferred.find(row => rowMatchesMessageId(row, messageId))
  if (group) return synthetic ? undefined : preferred[0]
  const match = normalized(snippet).replace(/^…/, '')
  const matches = match ? preferred.filter(row => normalized(row[1].texts?.join('') || row[1].text).includes(match)) : []
  if (synthetic) return matches.length === 1 ? matches[0] : undefined
  return matches[0] ?? (allowFallback ? (preferred[0] ?? rows[0]) : undefined)
}

export function jumpKey(messages: Map<string, Message>, jump: MessageJump, session: string, allowFallback = true) {
  const target = messageJumpTarget(jump.sessionId ?? session, jump)
  return target ? findMessageRow(messages, session, target, allowFallback)?.[0] : undefined
}
