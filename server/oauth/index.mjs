// Host-only Cordis companion. The Host owns every OAuth exchange and credential.
import { randomUUID } from 'node:crypto'
export const name = 'nsh-oauth'
export const inject = ['webServer', 'connection', 'connection.authentication', 'authorization', 'credentials']
const routes = new Map([['chatgpt', 'openai-codex'], ['githubcopilot', 'github-copilot'], ['supergrok', 'xai']])

function start(authorization, key) {
  const controller = new AbortController()
  const attempt = { controller, view: { attemptId: randomUUID(), status: 'pending' } }
  const timer = setTimeout(() => controller.abort(), 15 * 60_000)
  timer.unref()
  const interaction = {
    notify({ url, code }) {
      if (controller.signal.aborted || attempt.view.status !== 'pending') return
      if (url && URL.canParse(url)) {
        const link = new URL(url)
        if (link.protocol === 'https:' && !link.username && !link.password && !link.hash &&
            !['access_token', 'refresh_token', 'id_token', 'token'].some(k => link.searchParams.has(k))) attempt.view.url = link.href
      }
      if (typeof code === 'string' && /^[a-z0-9 -]{1,64}$/i.test(code)) attempt.view.code = code
    },
    async prompt({ kind, message, options, signal }) {
      controller.signal.throwIfAborted()
      signal?.throwIfAborted()
      if (kind === 'select' && options.some(o => o.id === 'device_code')) return 'device_code'
      if (attempt.answer || attempt.view.status !== 'pending') throw new Error('Unexpected prompt')
      const prompt = { kind, message }
      if (kind === 'select') prompt.options = options.map(({ id, label }) => ({ id, label }))
      attempt.view.prompt = prompt
      const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
      return new Promise((resolve, reject) => {
        const clear = () => {
          stop.removeEventListener('abort', abort)
          delete attempt.answer
          delete attempt.view.prompt
        }
        const abort = () => { clear(); reject(new Error('Cancelled')) }
        attempt.answer = value => {
          if (kind === 'select' && !prompt.options.some(o => o.id === value)) throw new Error('Invalid choice')
          clear()
          resolve(value)
        }
        stop.addEventListener('abort', abort, { once: true })
      })
    },
  }
  attempt.done = (async () => {
    let status = 'failed'
    try {
      const result = await authorization.begin({ key, method: 'oauth', interaction, signal: controller.signal })
      if (result.status === 'authorized') status = 'success'
      if (result.status === 'cancelled') status = 'cancelled'
    } catch {
      if (controller.signal.aborted) status = 'cancelled'
    } finally {
      clearTimeout(timer)
      controller.abort()
      attempt.view = { attemptId: attempt.view.attemptId, status }
    }
  })()
  return attempt
}

export function apply(ctx) {
  const attempts = new Map()
  async function describe(id) {
    const key = `llm-pi-ai/${routes.get(id)}`
    const info = await ctx.credentials.describeRecord(key)
    const flow = ctx.authorization.describe(key)
    return { id, authorized: info.configured && info.kind === 'grant',
      available: info.writable && info.kind !== 'api-key' && !!flow?.methods.some(m => m.id === 'oauth') }
  }
  async function dispatch({ action, id, attemptId, answer }) {
    if (action === 'list') return { providers: await Promise.all([...routes.keys()].map(describe)) }
    if (!routes.has(id)) throw new Error('Unknown provider')
    const key = `llm-pi-ai/${routes.get(id)}`
    const current = attempts.get(id)
    if (action === 'start') {
      if (current?.view.status === 'pending') return current.view
      if (!(await describe(id)).available) throw new Error('Unavailable')
      // The record lookup above can overlap a second start request.
      if (attempts.get(id)?.view.status === 'pending') return attempts.get(id).view
      const attempt = start(ctx.authorization, key)
      attempts.set(id, attempt)
      return attempt.view
    }
    if (action === 'logout') {
      current?.controller.abort()
      await current?.done
      if (ctx.authorization.describe(key)?.inFlight) throw new Error('Busy')
      if ((await ctx.credentials.describeRecord(key)).kind === 'grant') await ctx.credentials.deleteRecord(key)
      attempts.delete(id)
      return { ok: true }
    }
    if (!current || current.view.attemptId !== attemptId) throw new Error('Stale attempt')
    if (action === 'cancel') {
      current.controller.abort()
      await current.done
    } else if (action === 'answer') {
      if (!current.answer || typeof answer !== 'string' || !answer.trim()) throw new Error('Invalid answer')
      current.answer(answer)
    } else if (action !== 'poll') throw new Error('Unsupported operation')
    return current.view
  }
  ctx.effect(() => {
    const unregister = ctx.webServer.register({
      kind: 'exact', path: '/api/nsh-oauth', auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal?.kind !== 'owner' || req.headers.origin) return res.writeHead(403).end()
        if (req.method !== 'POST') return res.writeHead(405).end()
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return res.writeHead(415).end()
        try {
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 16384) return res.writeHead(413).end()
            chunks.push(chunk)
          }
          const result = await dispatch(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result))
        } catch { res.writeHead(400).end() }
      },
    })
    return () => {
      for (const attempt of attempts.values()) attempt.controller.abort()
      attempts.clear()
      unregister()
    }
  }, 'nsh-oauth:owner-route')
}
