import { effect, host, mount, setColorScheme, Storage } from 'nsh'
import { Shell } from '../../client/app/shell/shell'
import { createDshStore } from '../../client/shared/app-store'
import { modeInventory } from '../../plugins/builtin/bot/shared/mode-inventory'
import { atlasScene, atlasTranscript } from '../../scripts/screenshots/app/atlas'
import { atlas, reply, type AtlasEvent } from '../src/components/demos/atlas'
import { team } from './bot'

mount(() => {
  const en = host.params.en === true
  setColorScheme('dark')
  void Storage.setItem('app.updates', JSON.stringify({ automatic: false, preview: false }))
  void Storage.setItem('app.mode', 'classic')
  void Storage.setItem('layout_detail_panel_open', 'true')
  const { backend, snapshot, now } = atlasScene()
  const { plugins, bundles } = modeInventory(true)
  const bot = team(en, snapshot.settings.defaultModel)
  const scenes = atlas(en)
  snapshot.settings.lang = en ? 'en' : 'zh-CN'
  snapshot.settings.colorScheme = 'dark'
  Object.assign(snapshot.settings, { hardwareEnterSends: true })
  snapshot.sessions = scenes.map(({title}, i) => ({...snapshot.sessions[i], title}))
  const sessions = snapshot.sessions
  const respond = (value: unknown) => JSON.stringify({ok: true, value})
  const post = (event: AtlasEvent) => host.post('atlas', event)
  let current = 0
  let serial = 0
  let receivingModel = false
  const store = createDshStore({
    ...backend,
    dispatch(action, params) {
      const args = JSON.parse(params)
      const index = sessions.findIndex(row => row.id === args.sessionId)
      switch (action) {
        case 'plugins/list': return respond(plugins)
        case 'plugins/bundles': return respond(bundles)
        case 'plugins/market': return respond([])
        case 'dsh/http': return respond({ok: true, value: bot(args.body.endpoint, args.body.payload)})
        case 'workspaces/list': return respond(snapshot.workspaces)
        case 'settings/update': return respond(Object.assign(snapshot.settings, args))
        case 'sessions/list': case 'sessions/cached': return respond(sessions)
        case 'sessions/get': return respond(chats[index])
        case 'sessions/requestId': return respond('atlas-request-' + ++serial)
        case 'sessions/prompt': {
          const event = { kind: 'send', index, text: args.text } as const
          apply(event)
          post(event)
          return respond(chats[index])
        }
        case 'sessions/selectModel': {
          const model = snapshot.models.findIndex(row => row.provider === args.provider && row.id === args.model)
          if (model >= 0 && index >= 0) {
            const event = { kind: 'model', index, model } as const
            apply(event)
            if (!receivingModel) post(event)
          }
          return respond({ ...args, effort: args.reasoningEffort ?? null, defaultSave: null })
        }
        case 'sessions/setPermission': case 'sessions/setPreset': {
          Object.assign(chats[index], args)
          return respond(args)
        }
        case 'git/review': {
          const files = scenes[index]?.files.map(({ name, lines }) => {
            const added = lines.filter(line => line.startsWith('+')).length
            const removed = lines.filter(line => line.startsWith('-')).length
            const header = '@@ -1,' + (lines.length - added) + ' +1,' + (lines.length - removed) + ' @@'
            return { path: name, added, removed, status: 'M', unstaged: true, staged: false, binary: false,
              truncated: false, patch: [header, ...lines].join('\n') }
          })
          if (files) return respond({ root: sessions[index].cwd, branch: 'main', fingerprint: sessions[index].id, files })
          break
        }
      }
      return backend.dispatch(action, params)
    },
  })
  void Storage.setItem('ds-bot.selected.' + store.deviceScope(), 'room:0')
  const blank = store.transcript()
  const chats = sessions.map((session, index) => {
    const scene = scenes[index]
    const message = ['### ' + scene.answer, scene.detail, '- ' + scene.changes.join('\n- '), scene.tests].join('\n\n')
    return atlasTranscript(blank, session, [scene.request, message], now)
  })
  function apply(event: AtlasEvent) {
    const { index } = event
    const chat = chats[index]
    if (!chat) return
    if (event.kind === 'session') {
      current = index
      store.selectSession(sessions[index].id)
    } else if (event.kind === 'model') {
      const model = snapshot.models[event.model]
      if (model) {
        sessions[index].model = model.id
        chat.model = model.id
      }
    } else {
      const pair = atlasTranscript(blank, sessions[index], [event.text, reply(en, index, event.text)], Date.now())
      const turn = chat.turns.length + 1, seq = chat.items.length + 1
      chat.turns.push({...pair.turns[0], turn, startSeq: seq, endSeq: seq + 1})
      chat.items.push(...pair.items.map((item, i) => ({...item, id: 'message-' + (seq + i), seq: seq + i, turn})))
    }
  }
  store.selectSession(sessions[0].id)
  effect(() => {
    const id = store.activeSessionId()
    const index = sessions.findIndex(row => row.id === id)
    if (index >= 0 && current !== index) {
      current = index
      post({kind: 'session', index})
    }
  })
  host.on('atlas', (event: AtlasEvent) => {
    // Let the native picker action update the provider as well as the model ID.
    if (event.kind === 'model' && event.index === current && store.activeSessionId()) {
      const model = snapshot.models[event.model]
      if (!model) return
      receivingModel = true
      try {
        store.executeSlashCommand('/model ' + store.modelKey(model))
      } finally {
        receivingModel = false
      }
      return
    }
    apply(event)
    if (event.index === current && event.kind !== 'session') store.refreshActiveTranscript()
  })
  host.post('atlas', {kind: 'ready'})
  return <Shell store={store} />
})
