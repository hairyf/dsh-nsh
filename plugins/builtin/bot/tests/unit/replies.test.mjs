import test from "node:test";
import assert from "node:assert/strict";
import { chatRows, quoteReply } from "../../app/conversation/conversation-rows.ts";

for (const t of [zh => zh, (_, en) => en]) {
  test(`DS Bot ${t('zh', 'en')}: hidden steps are never rows, clocks or jump destinations`, () => {
    const time = new Date(2026, 11, 23, 18).getTime()
    const summaries = [
      { kind: 'steps', turn: 1, time, tools: Array(24).fill({ name: 'read' }), ms: 73000 },
      { kind: 'steps', turn: 2, time, tools: [{ name: 'write' }] },
      { kind: 'steps', turn: 3, time, ms: 2000 },
    ]
    const hidden = chatRows({ items: summaries }, t)
    assert.deepEqual(hidden.rows, [])
    assert.equal(hidden.notices.size, 0)
    assert.equal(hidden.messages.size, 0)
    const visible = [
      { kind: 'user', text: '用了 1 个工具', time: time - 3600000 },
      { kind: 'bot', text: 'Used 24 tools · thought for 73s', time: time + 10, turn: 1 },
      { kind: 'closed', closed: 'replied', title: 'Confirm' },
    ]
    const mixed = chatRows({ items: [visible[0], ...summaries, ...visible.slice(1)] }, t)
    assert.deepEqual(mixed.rows, chatRows({ items: visible }, t).rows)
    assert.deepEqual([...mixed.messages.values()], visible)
  })
}

test('Live replies preserve duplicate bubbles and remove only assistant DSML tags', () => {
  const input = '原文 </DSML invoke> 不修改'
  const page = { sessionId: 'current', items: [
    { kind: 'user', text: input },
    { kind: 'post', texts: ['重复', '重复', '</｜｜DSML｜｜ invoke>'] },
    { kind: 'post', texts: ['重复', '重复'] },
    { kind: 'bot', text: '</DSML calls>' },
    { kind: 'bot', text: '输出中\n</DSML invoke>', live: true },
  ] }
  const { rows } = chatRows(page, zh => zh)
  assert.deepEqual(rows.map(r => r.item.text), [input, '重复\n\n重复', '重复\n\n重复', '输出中'])
  assert.equal(rows[3].item.streaming, true)
  assert.equal(rows[3].item.isFinalAnswer, false)
  assert.equal(rows[3].showActions, false)
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length)
})

test('Reply retains source indentation, blank lines and the tail of long messages', () => {
  assert.equal(quoteReply('  a\r\n\rb   '), '>   a\n> \n> b   ')
  assert.equal(quoteReply('a'.repeat(201)), '> ' + 'a'.repeat(201))
})

test('Turn and session bound tool detail is available without inline statistics', () => {
  const first = { kind: 'bot', text: 'First part', turn: 1, sessionId: 'old' }
  const second = { kind: 'bot', text: 'Second part', turn: 1, sessionId: 'current' }
  const items = [first, { kind: 'steps', sessionId: 'old', turn: 1, tools: [{ name: 'write' }] },
    { kind: 'divider' }, { kind: 'steps', turn: 1, tools: [{ name: 'ignored' }] }, { kind: 'divider' },
    second, { kind: 'steps', turn: 1, sessionId: 'current', tools: [{ name: 'read', ok: false }], ms: 73000 }]
  const page = { items, sessionId: 'current', earlierCount: 2 }
  const en = (_, value) => value
  const { rows, steps, earlier } = chatRows(page, en)
  assert.equal(rows.length, 3)
  assert.equal(earlier.has(first), true)
  assert.equal(earlier.has(second), false)
  assert.deepEqual(steps.get(rows[0].key).tools, ['write'])
  assert.deepEqual(steps.get(rows[2].key), { title: 'Used 1 tool · thought for 73s', tools: ['read — failed'] })
  assert.deepEqual(chatRows(page, en, true).rows.at(-1).details, ['read — failed'])
})
