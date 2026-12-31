import { atlas, reply } from '../src/components/demos/atlas'

// The native DS Bot adapter talks to the same in-memory Atlas workspace as Classic.
export function team(en: boolean, model: string) {
  const scenes = atlas(en)
  const now = Date.now()
  const bots = [
    ['lead', 'Aria', en ? 'Project lead' : '项目负责人', 'blue', 'star'],
    ['dev', 'Finn', en ? 'Search' : '搜索', 'green', 'sprout'],
    ['qa', 'Nova', en ? 'QA' : '测试', 'orange', 'bear'],
  ].map(([id, name, role, color, shape], i) => ({
    id, name, role, color, avatar: { shape }, model, sessionId: 'session-' + id, main: i === 0,
    lastAt: now - (20 + i) * 60000, preview: [scenes[0].answer, scenes[0].detail, scenes[0].tests][i],
  }))
  const rooms = scenes.map((scene, i) => ({
    id: String(i), name: scene.title, sessionId: 'room-' + i, members: bots.map(bot => bot.id),
    admin: 'lead', mode: 'admin', named: true, lastAt: now - (i + 1) * 60000, preview: 'Nova: ' + scene.tests,
  }))
  const state = {
    bots, rooms, revision: 1, mainBotId: 'lead', mainBotIds: ['lead'], prefs: { layout: 'bubble' },
    models: [{ name: 'DeepSeek V4 Pro', ref: model }], defaultModel: model, work: { approvals: [], rooms: {} },
  }
  const chats = [...rooms, ...bots].map(({sessionId, id, preview}, i) => {
    const room = i < rooms.length
    const scene = scenes[room ? i : 0]
    const lines = room ? [['', scene.request], ['lead', scene.answer], ['dev', scene.detail + '\n\n- ' + scene.changes.join('\n- ')], ['qa', scene.tests]] : [['', scene.request], [id, preview]]
    const items = lines.map(([botId, text], seq) => ({
      kind: botId ? 'post' : 'user', botId, text, id: String(seq), seq, time: now - (lines.length - seq) * 60000, sessionId,
    }))
    return { sessionId, roomId: room ? id : undefined, botId: room ? undefined : id, running: false, speaking: null, items }
  })
  return (endpoint: string, payload: Record<string, string>) => {
    switch (endpoint) {
      case 'state': return state
      case 'room-chat': return chats.find(chat => chat.roomId === payload.roomId)
      case 'chat': return chats.find(chat => chat.botId === payload.botId)
      case 'notices': return { boot: 'atlas', seq: 0, reset: true, notices: [] }
      case 'session-page': return { records: [] }
      case 'send': {
        const chat = chats.find(row => row.sessionId === payload.sessionId)
        if (!chat) return false
        const answer = reply(en, Number(chat.roomId ?? 0), payload.text)
        for (const [botId, text] of [['', payload.text], [chat.botId ?? 'lead', answer]]) {
          const seq = chat.items.length
          chat.items.push({ kind: botId ? 'post' : 'user', botId, text, id: String(seq), seq, sessionId: chat.sessionId, time: Date.now() })
        }
        state.revision++
        return true
      }
      default: return null
    }
  }
}
