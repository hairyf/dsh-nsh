import test from "node:test";
import assert from "node:assert/strict";
import { botApi } from "../../shared/api.ts";
import { chatRows } from "../../app/conversation/conversation-rows.ts";
import { failureReport } from "../../app/conversation/system-message.ts";

const zh = first => first
const en = (_, second) => second
const room = { kind: 'room', id: 'room' }
const time = new Date(2025, 10, 1, 18).getTime()
const schedule = { sessionId: 'part', kind: 'event', event: 'schedule', id: '7', text: 'check\n' + 'abcd'.repeat(120), time }
const end = (seq, kind, extra = {}) => ({ event: {
  type: 'turn/end', seq, time: time + seq, data: { turn: seq, reason: { kind, ...extra } },
} })
function bridge(page, events) {
  return botApi({ requestAsync: async (method, { path, body }) => {
    assert.equal(method, 'dsh/http')
    assert.equal(path, '/api/bot')
    if (body.endpoint === 'room-chat') return { ok: true, value: page }
    assert.equal(body.endpoint, 'session-page')
    return { ok: true, value: { records: await events(body.payload) } }
  } })
}

test('room-chat and chat project schedules, not raw prompts; do not reclassify user messages', () => {
  const { rows, messages, notices } = chatRows({ items: [
    schedule, { kind: 'event', role: 'schedule', text: 'task' },
    { kind: 'event', event: 'schedule', text: '  [SCHEDULE CHANGE]\r\nnot a delivery' },
    { kind: 'relay', reply: { kind: 'schedule', text: '' } },
    { kind: 'user', text: schedule.text },
  ] }, en)
  assert.equal(rows.length, 5)
  assert.equal(messages.size, 4)
  assert.equal(messages.get(rows[1].key), schedule)
  assert.equal(rows[1].item.text, 'Scheduled task: ' + schedule.text.slice(0, 80).replace('\n', ' '))
  assert.equal(rows[2].item.text, 'Scheduled task: task')
  assert.equal(rows[3].item.text, 'Routine started')
  assert.equal(rows[4].item.text, schedule.text)
  assert.deepEqual([...notices.values()].map(row => row.kind), ['clock', 'schedule', 'schedule', 'schedule'])
})

test('clock separators follow dated entries and 30-minute gaps across prepended pages', () => {
  const timed = (at, id) => ({ kind: 'user', id, time: at, text: 'test' })
  const halfHour = 30 * 60 * 1000
  const items = [timed(0, '0'), schedule, timed(null, 'n'), timed(time + halfHour - 1, '1'), timed(time + 2 * halfHour - 1, '2')]
  const result = chatRows({ items }, en)
  assert.deepEqual([...result.notices.values()].map(row => row.kind), ['clock', 'schedule', 'clock'])
  const earlier = chatRows({ items: [timed(time - 100, 'old'), ...items] }, en)
  assert.equal([...earlier.notices.values()].filter(row => row.kind === 'clock').length, 2)
  assert.equal(result.rows.at(-1).key, earlier.rows.at(-1).key)
  assert.equal(result.rows.at(-2).key, earlier.rows.at(-2).key)
})

test('one bounded session read enriches a room tip with actual interrupted turn, in order and without touching cursors', async () => {
  const page = { roomId: 'room', tip: { sessionId: 'part', seq: 15, boot: 'host' }, cursor: { part: 0, beforeSeq: 6 },
    items: [schedule, { sessionId: 'part', kind: 'user', id: '11', text: 'later' }] }
  const requests = []
  const api = bridge(page, payload => {
    requests.push(payload)
    return [end(5, 'interrupted'), end(8, 'completed'), end(9, 'interrupted'), end(9, 'interrupted'), end(16, 'interrupted')]
  })
  const result = await api.chat(room)
  await api.chat(room)
  assert.deepEqual(requests, [{ sessionId: 'part', maxMessages: 60, throughSeq: 15 }])
  assert.equal(result.cursor, page.cursor)
  assert.equal(page.items.length, 2)
  assert.deepEqual(result.items.map(item => item.kind), ['event', 'turn-error', 'user'])
  const notices = [...chatRows(result, zh).notices.values()]
  assert.equal(notices[1].text.startsWith('定时任务：'), true)
  assert.equal(notices[2].text, 'DeepSeek Harness 中断，本轮未能完成。')
  assert.equal(failureReport(notices[2].facts), 'Code: INTERRUPTED\nMessage: The DSH process exited before this turn finished.')
  page.tip.seq++
  await api.chat(room)
  assert.equal(requests.length, 2)
  const separate = bridge(page, () => [])
  assert.equal(await separate.chat(room), page)
})

test('earlier page uses its own session and upper bound; hide credentials for both card and copy', async () => {
  const page = { roomId: 'room', cursor: { part: 0 }, items: [schedule] }
  const requests = []
  const result = await bridge(page, payload => {
    requests.push(payload)
    return [end(10, 'aborted', { reason: { kind: 'user' } }), end(11, 'error', {
      error: { code: 'SERVER', message: 'credential', status: 401, requestId: 'req' },
    }), end(12, 'interrupted')]
  }).chat(room, { beforeSeq: 12, part: 1 })
  assert.deepEqual(requests, [{ sessionId: 'part', maxMessages: 60, beforeSeq: 12 }])
  assert.equal(result.items.length, 2)
  assert.equal(JSON.stringify(result).includes('credential'), false)
  const card = [...chatRows(result, en).notices.values()].at(-1)
  assert.equal(failureReport(card.facts), 'Code: SERVER\nHTTP status: 401\nRequest ID: req')
  const member = [...chatRows({ items: [{ kind: 'event', event: 'failed', name: 'Bot', code: 'AUTH', text: 'credential' }] }, en).notices.values()][0]
  assert.equal(member.kind, 'group-failure')
  assert.equal(JSON.stringify(member).includes('credential'), false)
})

test('no credentials, unconfirmed events and inaccessible session logs never imply interruption', async () => {
  const page = { roomId: 'room', items: [schedule] }
  for (const read of [() => { throw Error('bot/refused') }, () => [], () => [
    end(10, 'aborted', { reason: { kind: 'user' } }), end(11, 'forked'), end(12, 'completed'),
    { event: { ...end(13, 'interrupted').event, type: 'turn/start' } },
  ]]) assert.equal(await bridge(page, read).chat(room), page)
  const missing = { roomId: 'room', items: [{ ...schedule, sessionId: undefined }] }
  let requests = 0
  assert.equal(await bridge(missing, () => { requests++; return [] }).chat(room), missing)
  assert.equal(requests, 0)
})

test('no cross-room, mixed-session, skipped-part or malformed failures', async () => {
  const page = { roomId: 'room', items: [schedule] }
  let requests = 0
  const read = () => { requests++; return [end(8, 'interrupted')] }
  for (const invalid of [
    { ...page, roomId: 'another' },
    { ...page, tip: { sessionId: 'head', seq: 8 } },
    { ...page, items: [schedule, { ...schedule, sessionId: 'other' }] },
  ]) assert.equal(await bridge(invalid, read).chat(room), invalid)
  assert.equal(await bridge(page, read).chat(room, { part: 2, beforeSeq: 11 }), page)
  assert.equal(requests, 0)
  assert.equal(await bridge(page, () => [
    end(7, 'error', { error: {} }), end(8, 'error', { error: 'invalid' }), end(-1, 'interrupted'),
    { event: { ...end(9, 'interrupted').event, time: null } },
  ]).chat(room), page)
})

test('concurrent refreshes share one read, decline retries back off and do not leak across connections', async () => {
  const page = { roomId: 'room', items: [schedule] }
  let requests = 0
  const denied = bridge(page, () => { requests++; throw Error('bot/refused') })
  await Promise.all([denied.chat(room), denied.chat(room)])
  await denied.chat(room)
  assert.equal(requests, 1)
  const allowed = bridge(page, () => {
    requests++
    return [end(8, 'aborted', { reason: { kind: 'hook', reason: 'deepseek-account/signed-out' } }),
      end(9, 'error', { error: { code: 'SERVER', status: 503, requestId: 'r1', message: 'not available' } })]
  })
  const result = await allowed.chat(room)
  await allowed.chat(room)
  assert.equal(requests, 2)
  assert.deepEqual(result.items.slice(1).map(item => item.code), ['ACCOUNT_SIGNED_OUT', 'SERVER'])
  assert.equal(failureReport([...chatRows(result, en).notices.values()].at(-1).facts),
    'Code: SERVER\nHTTP status: 503\nRequest ID: r1\nMessage: not available')
})
