// DS Bot e818174f1 src/host/mobile.js roomChat and src/host/session-follow.js.
// Copyright 2026 Fei2411 and the DS Bot contributors (Apache-2.0).
// Turn endings follow DSH 22f5e5ba5f ui-chat/conversation-nodes/turn-error.ts,
// Copyright (c) 2026 DeepSeek (MIT, see ./NOTICE.txt).
import type { JsonValue } from "../../../../client/shared/contracts/models";
import type { Message, Page } from "./api.ts";
import { isAuthLikeFailure } from "../notice/i18n.ts";

type EndReason = {
  kind: string
  error?: { code?: string; message?: string; status?: number; requestId?: string }
  reason?: { kind?: string; reason?: string }
}
type SessionEvent = {
  seq: number; time: number; type: string; data?: { turn?: number; reason?: EndReason }
}
type SessionPage = { records: { event: SessionEvent }[] }
type RoomPage = Page & { tip?: { boot?: string; sessionId: string; seq: number } }
type Read = (endpoint: string, payload: JsonValue) => Promise<SessionPage>

function endFailure(reason?: EndReason): EndReason['error'] {
  switch (reason?.kind) {
    case 'error': return reason.error
    case 'aborted':
      return reason.reason?.kind === 'hook' && reason.reason.reason === 'deepseek-account/signed-out'
        ? { message: 'Stopped because you signed out of DeepSeek.', code: 'ACCOUNT_SIGNED_OUT' } : undefined
    case 'interrupted': return { message: 'The DSH process exited before this turn finished.', code: 'INTERRUPTED' }
  }
}

function cursorNumber(cursor: JsonValue | undefined, field: 'beforeSeq' | 'part') {
  const n = cursor && typeof cursor === 'object' && !Array.isArray(cursor) ? cursor[field] : undefined
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

// roomItems uses the event seq as the id of direct inputs, but ledger replies
// are named by callId:index. Keep ledger order; never sort the room by time.
function precedes(row: Message, failure: Message) {
  const seq = row.seq ?? (row.id && /^\d+$/.test(row.id) ? Number(row.id) : undefined)
  if (seq !== undefined) return seq <= failure.seq!
  if (row.turn != null) return row.turn <= failure.turn!
  return row.time == null || row.time <= failure.time!
}

// A single bounded read alongside the room page, not a scan or a request per
// message. Cache only projected failures, scoped to this connection and tip.
export function createRoomFailureReader(read: Read) {
  let latest: { key: string; failures: Promise<Message[]>; expires: number } | undefined
  let unavailable: { scope: string; until: number } | undefined
  return async function withRoomFailures(page: RoomPage, cursor?: JsonValue): Promise<Page> {
    const { items, tip } = page
    const sessionId = items.find(item => item.sessionId)?.sessionId ?? tip?.sessionId
    if (typeof sessionId !== 'string' || !sessionId.trim() || items.some(item => item.sessionId && item.sessionId !== sessionId)) return page
    if (tip && tip.sessionId !== sessionId) return page // room-chat skipped an empty head part
    const scope = JSON.stringify([page.roomId, sessionId, tip?.boot])
    if (unavailable?.scope === scope && unavailable.until > Date.now()) return page
    const first = cursorNumber(page.cursor, 'beforeSeq'), before = cursorNumber(cursor, 'beforeSeq')
    // If the host skipped an empty history part, its beforeSeq isn't a cut in this log.
    const part = cursorNumber(cursor, 'part'), next = cursorNumber(page.cursor, 'part')
    if (before !== undefined && part !== undefined && next !== (first === undefined ? part - 1 : part) && !(part === 0 && next === undefined)) return page
    const through = tip && Number.isSafeInteger(tip.seq) && tip.seq >= 0 ? tip.seq : undefined
    const last = items[items.length - 1]
    const key = JSON.stringify([scope, first, through, through === undefined ? [items.length, last?.id, last?.seq, last?.time, page.running] : null])
    const load = async () => {
      const result = await read('session-page', {
        sessionId, maxMessages: 60,
        ...(before !== undefined ? { beforeSeq: before } : {}),
        ...(through !== undefined ? { throughSeq: through } : {}),
      })
      const failures: Message[] = []
      for (const record of result.records) {
        const event = record?.event
        const turn = event?.data?.turn
        if (event?.type !== 'turn/end' || !Number.isSafeInteger(event.seq) || event.seq < 0
          || typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 0 || !Number.isFinite(event.time)) continue
        if ((first !== undefined && event.seq < first) || (before !== undefined && event.seq >= before)
          || (through !== undefined && event.seq > through)) continue
        const error = endFailure(event.data?.reason)
        if (!error) continue
        const code = typeof error.code === 'string' ? error.code.trim() : undefined
        const status = typeof error.status === 'number' ? error.status : undefined
        const text = !isAuthLikeFailure(code, status) && typeof error.message === 'string' ? error.message : ''
        if (!code && !text.trim() && !isAuthLikeFailure(code, status)) continue
        failures.push({ kind: 'turn-error', sessionId, seq: event.seq, turn, time: event.time,
          code, status, text, requestId: typeof error.requestId === 'string' ? error.requestId : undefined })
      }
      return failures
    }
    // Remote DS Bot installations can refuse session-* reads. Leave room-chat
    // authoritative; never infer a failure from missing output or a paused task.
    const cached = cursor == null && latest?.key === key && latest.expires > Date.now() ? latest : undefined
    const pending = cached?.failures ?? load()
    if (cursor == null && !cached) {
      // A dormant session has no live sequence. Revalidate that page periodically.
      latest = { key, failures: pending, expires: through === undefined ? Date.now() + 10_000 : Infinity }
    }
    let failures: Message[]
    try { failures = await pending } catch {
      if (latest?.failures === pending) latest = undefined
      unavailable = { scope, until: Date.now() + 30_000 }
      return page
    }
    if (!failures.length) return page
    const seen = new Set(items.filter(row => row.kind === 'turn-error').map(row => row.seq))
    const merged: Message[] = []
    let index = 0
    for (const failure of failures) {
      if (seen.has(failure.seq)) continue
      seen.add(failure.seq)
      while (index < items.length && precedes(items[index], failure)) merged.push(items[index++])
      merged.push(failure)
    }
    return { ...page, items: [...merged, ...items.slice(index)] }
  }
}
