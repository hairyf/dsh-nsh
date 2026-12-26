// Portions adapted from DS Bot e818174f1 (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH: map wire items to shared rows.
import type { ChatRow } from "../../../../client/app/features/chat/chat-rows";
import type { TranscriptItem } from "../../../../client/shared/contracts/models";
import { sessionEventMessageId, type Message, type Page, type Target, type Team } from '../api.ts';
import type { TeamState } from '../notice/connection.ts';
import { ownWorkOf } from '../notice/mark-state.ts';
import { t, clockLabel, messageClock as stamp } from '../notice/i18n.ts';
import type { MessageJump, Translate } from "./contracts";
import { systemMessage, type SystemMessage } from './system-message.ts';

import { handoffTitleOf, roundEventText, relayReplyText, settledQuestionPicks, stripLongNote, withLocale } from './conversation-text.ts';

type Row = Extract<ChatRow, { kind: "user" | "assistant" | "notice" }>;

// DS Bot e818174f1 mobile/src/ui/phrases.ts, team/mark-state.ts, screens/Chat.tsx
export function running(team: Team, target: Target, page?: Page) {
  const bot = target.kind === 'bot' ? target : undefined
  const room = target.kind === 'room' ? target : undefined
  const agent = target.kind === 'agent' ? target : undefined
  const doing = bot !== undefined ? ownWorkOf(team as TeamState, bot.id) : undefined
  const roomWork = room !== undefined ? (team?.work?.rooms?.[room.id] ?? []) : []
  const agentWork = agent !== undefined ? team?.work?.agents?.[agent.id] : undefined
  const running = doing !== undefined || roomWork.length > 0 || agentWork != null
  return running || (room !== undefined && page?.running === true)
}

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
export function messageClock(time: number | undefined, translate: Translate) {
  return validTime(time) ? withLocale(translate('zh', 'en') === 'zh' ? 'zh' : 'en', () => stamp(time)) : ''
}

// mobile/src/screens/chat/items.tsx: retain the wire-level parsing, but project
// the resulting content to host rows instead of constructing React Native views.
function content(item: Message) {
  const wholeFile = item.file?.attachmentId !== undefined ? item.file : item.whole?.file?.attachmentId !== undefined ? item.whole.file : undefined
  const bodyTexts = item.texts != null && item.texts.length > 0
    ? item.texts.filter(entry => typeof entry === 'string' && entry.trim() !== '')
    : (item.text ?? '') !== '' ? [wholeFile !== undefined ? stripLongNote(item.text ?? '') : (item.text ?? '')] : []
  const bodyJoined = bodyTexts.join('\n\n')
  const source = item.answers != null
    ? item.answers.map(answer => [...(answer.selected ?? []), ...(answer.custom ? [answer.custom] : [])].join(', ')).join('\n')
    : bodyJoined
  if (item.kind === 'steps') {
    const tools = item.tools ?? []
    const seconds = typeof item.ms === 'number' ? Math.round(item.ms / 1000) : undefined
    return (tools.length === 1 ? t('Used {count} tool', { count: tools.length }) : t('Used {count} tools', { count: tools.length }))
      + (seconds !== undefined && seconds > 0 ? t(' · thought for {seconds}s', { seconds }) : '')
  }
  if (item.kind === 'divider') return validTime(item.time) ? clockLabel(item.time) : ''
  if (item.kind === 'relay') return relayReplyText(item.reply) ?? ''
  if (item.kind === 'event') {
    if (item.role === 'paused') return t('Paused after {count} Bot relays. Waiting: {names}', { count: item.ms ?? 0, names: item.text ?? '' })
    const name = item.name ?? t('a Bot')
    const round = roundEventText(name, item.event, item.text, item.code, item.status)
    if (round !== undefined) return round
    const label = ({ request: t('asked for work'), reply: t('replied'), report: t('reported back'), stopped: t('stopped') } as Record<string, string>)[item.role ?? ''] ?? item.role ?? ''
    return label ? t('{name} {event}', { name, event: label }) : item.text ?? ''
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

export function chatRows(page: Page | undefined, translate: Translate) {
  return withLocale(translate('zh', 'en') === 'zh' ? 'zh' : 'en', () => projectRows(page));
}

function projectRows(page: Page | undefined) {
  const rows: Row[] = [], messages = new Map<string, Message>();
  const notices = new Map<string, SystemMessage>();
  const items = page?.items ?? [], keys = keysOf(items);
  let before: number | undefined;
  for (const [index, m] of items.entries()) {
    const notice = systemMessage(m);
    const text = notice?.text ?? content(m);
    if (!text.trim() && m.kind !== "divider") continue;
    const key = keys[index];
    messages.set(key, m);
    const kind = m.kind === "user" || m.kind === "answer" ? "user"
      : m.kind === "bot" || m.kind === "post" ? "assistant" : "notice";
    const item: TranscriptItem & { noticeKind?: string } = {
      id: m.messageId ?? m.id ?? key, feedbackMessageId: null, requestId: m.requestId ?? null, forkAtSeq: null,
      interrupted: false, isFinalAnswer: kind === "assistant", seq: m.seq ?? 0, turn: m.turn ?? 0,
      role: kind === "notice" ? "system" : kind, text, reasoning: null, reasoningTranslated: null,
      streaming: false, tools: [], attachments: [], dshUiBlocks: [], dshAppBlocks: [],
      timestamp: validTime(m.time) ? m.time : 0,
      model: null, inputTokens: 0, outputTokens: 0, reasoningTokens: null, cacheReadTokens: 0,
      durationMs: m.ms ?? 0, feedback: null, versionIndex: 0, versionCount: 1,
      noticeKind: m.kind === "divider" ? "separator" : kind === "notice" ? "caption" : undefined,
    };
    // cells.js ChatRows: the first dated entry and pauses of at least 30 minutes.
    // Render-only separators never enter the wire message map or jump targets.
    if (m.kind === 'divider') before = undefined;
    else if (validTime(m.time)) {
      if (before === undefined || m.time - before >= 30 * 60 * 1000) {
        const clockKey = `${key}:clock`, label = clockLabel(m.time);
        notices.set(clockKey, { kind: 'clock', text: label });
        rows.push({ kind: 'notice', key: clockKey, stable: true, item: {
          ...item, id: clockKey, role: 'system', requestId: null, isFinalAnswer: false, durationMs: 0,
          noticeKind: 'caption', text: label,
        } });
      }
      before = m.time;
    }
    if (notice) notices.set(key, notice);
    const row = { key, item, stable: !m.live };
    if (kind === "assistant") rows.push({ ...row, kind, showActions: true });
    else if (kind === "notice" && m.kind === "steps") {
      const details = m.tools?.map(tool => (tool.label || tool.name) + (tool.ok === false ? t(' — failed') : ""));
      rows.push({ ...row, kind, details });
    } else rows.push({ ...row, kind });
  }
  return { rows, messages, notices };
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
