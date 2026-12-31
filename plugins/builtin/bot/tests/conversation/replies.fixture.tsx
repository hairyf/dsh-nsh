import { mount, signal, windowSize } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { FixtureRoot } from "../fixtures/settings-fixture";

// Only the transport is simulated: real team polling, pagination, cards and composer.
mount(() => {
  let active = true, pending = true, waiting = true
  const now = Date.now()
  let sent: { sessionId: string; text: string; requestId: string } | undefined
  const time = new Date(2026, 11, 23, 18).getTime()
  const store = {
    settings: () => ({ lang: 'zh-CN', shortcuts: {} }),
    showNotice(_title: string, message: string) { throw Error(message) },
    async requestAsync(_method: string, { body: { endpoint, payload } }: any) {
      const ok = (value: unknown) => ({ ok: true, value })
      if (endpoint === 'notices') return ok({ boot: 'reply', seq: 0, reset: true, notices: [] })
      if (endpoint === 'state') return ok({
        prefs: { layout: active ? 'bubble' : 'flat' },
        bots: [{ id: 'atlas', name: 'Atlas', sessionId: 'part', color: 'blue' },
          { id: 'hello', name: '小助手', sessionId: 'greeting' }, { id: 'private', name: '保密测试', sessionId: 'secret' }],
        rooms: [{ id: 'room', name: '研发群', admin: 'atlas', members: ['atlas'] }],
        agents: [{ id: 'writer', name: 'Writer', sessions: ['agent'] }],
        work: { bots: { atlas: active ? { since: now - 12000, tool: 'read' } : undefined,
          hello: waiting ? { since: now - 2000 } : undefined },
          approvals: pending ? [{ id: 'approval', sessionId: 'agent', tool: 'read', answerable: true }] : [] },
        revision: 1 + Number(!active) + Number(!pending) + Number(!waiting),
      })
      if (endpoint === 'approval-answer' && payload.choice === 'reject') { pending = false; return ok(true) }
      if (endpoint === 'stop-chat') {
        if (payload.botId === 'hello') waiting = false
        else active = false
        return ok(true)
      }
      if (endpoint === 'send') { sent = payload; return ok(true) }
      if (endpoint === 'session-page') return ok({ records: [] })
      if (endpoint === 'agent-chat') return ok({ sessionId: 'agent', items: [
        { kind: 'bot', text: 'Agent 回复', id: 'agent', time },
        { kind: 'steps', tools: [{ name: 'read' }] },
        { kind: 'closed', closed: 'replied', title: '确认任务' },
      ] })
      if (endpoint === 'room-chat') return ok({ roomId: 'room', sessionId: 'room-current', items: [
        { kind: 'user', id: 'question', text: '进度如何？', time },
        { kind: 'post', id: 'post', sessionId: 'room-old', botId: 'atlas', texts: ['检查完成', '正在发布'], time },
        { kind: 'post', id: 'second', sessionId: 'room-old', botId: 'atlas', text: '已发布', time },
        ...(sent ? [{ kind: 'user', id: 'echo', ...sent }, { kind: 'post', id: 'received', text: sent.sessionId }] : []),
        { kind: 'steps', ms: 73000 },
      ] })
      if (endpoint === 'chat') {
        if (payload.botId === 'hello') return ok({ sessionId: 'greeting', items: [
          { kind: 'user', id: 'hello', text: 'hello', time: now - 85000 },
          { kind: 'bot', id: 'hi', text: 'Hello！我在 👋 今天想干点啥？', time: now - 12000 },
          { kind: 'steps', tools: Array.from({ length: 24 }, () => ({ name: 'read' })), ms: 73000 },
          { kind: 'user', id: 'nothing', text: '没什么', time: now - 2000 },
        ] })
        if (payload.botId === 'private') return ok({ sessionId: 'secret', items: [
          { kind: 'user', id: 'secret', text: '示例 sk-test1234567890abcdefghijklmn', time },
        ] })
        if (payload.cursor?.beforeSeq === 8) return ok({ sessionId: 'part', items: [
          { kind: 'steps', turn: 2, time: time - 7200000, tools: [{ name: 'ignored' }] },
        ], cursor: { part: 0, beforeSeq: 4 } })
        if (payload.cursor) return ok({ sessionId: 'part', items: [
          { kind: 'bot', id: 'old', turn: 1, text: '历史回复', time },
          { kind: 'steps', turn: 1, tools: [{ name: 'read' }] },
        ] })
        return ok({ sessionId: 'part', cursor: { part: 0, beforeSeq: 8 }, items: [
          { kind: 'user', id: 'question', turn: 3, text: '检查项目', time },
          { kind: 'bot', id: 'reply', turn: 3, text: active ? '**检查结果**' : '**检查结果**\n\n  ' + '长句'.repeat(110), time },
          { kind: 'steps', turn: 3, tools: Array.from({ length: 24 }, () => ({ name: 'read' })), ms: 73000 },
          { kind: 'bot', id: 'tail', turn: 4, text: active ? '实时回复' : '已停止回复', live: active, time },
        ] })
      }
      throw Error(endpoint)
    },
  } as unknown as DshStore
  const notification = signal<string[] | undefined>(undefined)
  return <FixtureRoot store={store} scope="bot-replies" compact={windowSize().width < 640}
    notificationPath={notification} consumeNotification={() => notification.set(undefined)} switchMode={() => {}} />
})
