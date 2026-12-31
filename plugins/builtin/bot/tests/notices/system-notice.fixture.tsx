import { mount, signal, View, windowSize } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { botApi, type Page, type Target } from "../../shared/api";
import { Conversation } from "../../app/conversation/conversation";

// Same two reads as a room refresh. Only the bridge is simulated.
mount(() => {
  const time = new Date(2026, 11, 23, 18).getTime()
  const target: Target = { kind: 'room', id: 'release', name: '发布', sessionId: 'part' }
  const store = {
    settings: () => ({ lang: 'zh-CN' }),
    requestAsync: async (_method: string, { body }: { body: { endpoint: string } }) => {
      if (body.endpoint === 'room-chat') return { ok: true, value: {
        roomId: target.id, tip: { boot: 'host', sessionId: 'part', seq: 9 },
        items: [{ kind: 'event', event: 'schedule', sessionId: 'part', id: '7', time,
          text: '执行每日全自动发版\n' + '检查构建结果。'.repeat(50) + '不应显示的尾部' }],
      } }
      if (body.endpoint === 'session-page') return { ok: true, value: { records: [{ event: {
        type: 'turn/end', time: time + 100, seq: 9, data: { turn: 1, reason: { kind: 'interrupted' } },
      } }] } }
      throw Error(body.endpoint)
    },
  } as unknown as DshStore
  const api = botApi(store), page = signal<Page | undefined>(undefined)
  const refresh = () => { void api.chat(target).then(value => page.set(value)) }
  const noop = () => {}
  refresh()
  return <Conversation chat={{
    api, store, target, compact: windowSize().width < 640, scope: 'notice-test', t: zh => zh,
    team: { bots: [], revision: 1 }, details: signal(false), readOnly: false,
    refresh, report: error => { throw error }, back: noop, openCopy: noop,
  }} sessionId={target.id} page={page()} pending={() => <View />} start={noop} refresh={refresh} earlier={noop} historyPaused={false} busy={false} error="" />
})
