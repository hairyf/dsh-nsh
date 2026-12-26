import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from './index.mjs'

const key = 'llm-pi-ai/openai-codex'
const owner = { principal: { kind: 'owner' } }

function fixture(t, begin) {
  let route
  const records = new Map()
  const credentials = {
    async describeRecord(key) {
      return { configured: records.has(key), writable: true, ...records.get(key) }
    },
    async deleteRecord(key) { return records.delete(key) },
  }
  const authorization = { begin, describe: () => ({ methods: [{ id: 'oauth' }] }) }
  apply({
    credentials, authorization,
    effect(setup) { t.after(setup()) },
    webServer: { register(value) { route = value; return () => {} } },
  })
  async function request(action, args = {}, status = 200, peer = owner, headers = {}) {
    const req = {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ id: 'chatgpt', action, ...args })) },
    }
    const res = {
      writeHead(code, headers) { this.code = code; this.headers = headers; return this },
      end(body) { this.body = body },
    }
    await route.handler(req, res, peer)
    assert.equal(res.code, status)
    if (status !== 200) return assert.equal(res.body, undefined)
    assert.equal(res.headers['cache-control'], 'no-store')
    return JSON.parse(res.body)
  }
  return { request, records, credentials, route }
}

test('only authenticated owners without an Origin can dispatch', async t => {
  const { request, credentials, route } = fixture(t)
  assert.equal(route.auth, 'required')
  assert.equal(route.path, '/api/nsh-oauth')
  const read = t.mock.method(credentials, 'describeRecord')
  await request('list', {}, 403, null)
  await request('list', {}, 403, { principal: { kind: 'member' } })
  await request('list', {}, 403, owner, { origin: 'https://example.invalid' })
  assert.equal(read.mock.callCount(), 0)
  await request('list')
  assert.equal(read.mock.callCount(), 3)
})

test('device_code is automatic; success clears the verification details', async t => {
  const finish = Promise.withResolvers()
  let choice
  const begin = t.mock.fn(async ({ interaction }) => {
    choice = await interaction.prompt({ kind: 'select', options: [{ id: 'browser' }, { id: 'device_code' }] })
    interaction.notify({ url: 'https://example.invalid/device', code: 'AB-CD' })
    return finish.promise
  })
  const { request } = fixture(t, begin)
  const { attemptId } = await request('start')
  assert.ok(attemptId)
  const pending = await request('start')
  assert.equal(begin.mock.callCount(), 1)
  const [input] = begin.mock.calls[0].arguments
  assert.equal(input.key, key)
  assert.equal(input.method, 'oauth')
  assert.equal(choice, 'device_code')
  assert.deepEqual(pending, { attemptId, status: 'pending', url: 'https://example.invalid/device', code: 'AB-CD' })
  finish.resolve({ status: 'authorized', token: 'private' })
  await finish.promise
  assert.deepEqual(await request('poll', { attemptId }), { attemptId, status: 'success' })
})

test('select prompts reject invalid answers and cancellation aborts a follow-up prompt', async t => {
  let selected, signal
  const { request } = fixture(t, async input => {
    signal = input.signal
    selected = await input.interaction.prompt({ kind: 'select', message: 'Region', options: [{ id: 'eu', label: 'Europe', internal: 'private' }] })
    await input.interaction.prompt({ kind: 'text', message: 'Code', signal })
    return { status: 'authorized' }
  })
  const { attemptId, prompt } = await request('start')
  assert.deepEqual(prompt, { kind: 'select', message: 'Region', options: [{ id: 'eu', label: 'Europe' }] })
  for (const answer of [' ', 'unknown', 1]) await request('answer', { attemptId, answer }, 400)
  await request('answer', { attemptId, answer: 'eu' })
  assert.equal(selected, 'eu')
  assert.deepEqual((await request('poll', { attemptId })).prompt, { kind: 'text', message: 'Code' })
  assert.deepEqual(await request('cancel', { attemptId }), { attemptId, status: 'cancelled' })
  assert.equal(signal.aborted, true)
  await request('answer', { attemptId, answer: 'late' }, 400)
})

test('stale requests cannot inspect or change a replacement attempt', async t => {
  const { request } = fixture(t, ({ interaction }) => interaction.prompt({ kind: 'text', message: 'Code' }))
  const { attemptId } = await request('start')
  await request('cancel', { attemptId })
  const current = await request('start')
  assert.notEqual(current.attemptId, attemptId)
  for (const action of ['poll', 'answer', 'cancel']) await request(action, { attemptId, answer: 'late' }, 400)
  assert.deepEqual(await request('poll', { attemptId: current.attemptId }), current)
})

test('list exposes flags only; logout checks the live record before deleting grants', async t => {
  const { request, records } = fixture(t)
  const grant = { kind: 'grant', token: 'private' }
  const apiKey = { kind: 'api-key', value: 'private' }
  records.set(key, grant)
  records.set('llm-pi-ai/github-copilot', apiKey)
  records.set('llm-pi-ai/xai', { writable: false })
  assert.deepEqual(await request('list'), { providers: [
    { id: 'chatgpt', authorized: true, available: true },
    { id: 'githubcopilot', authorized: false, available: false },
    { id: 'supergrok', authorized: false, available: false },
  ] })
  for (const replacement of [apiKey, { kind: 'other', value: 'private' }]) {
    records.set(key, replacement)
    assert.deepEqual(await request('logout'), { ok: true })
    assert.equal(records.get(key), replacement)
  }
  records.set(key, grant)
  assert.deepEqual(await request('logout'), { ok: true })
  assert.equal(records.has(key), false)
})

test('unsafe notifications and backend error details stay private', async t => {
  const failure = Promise.withResolvers()
  const { request, credentials } = fixture(t, ({ interaction }) => {
    interaction.notify({ url: 'https://example.invalid/?access_token=private', code: 'token=private' })
    return failure.promise
  })
  const pending = await request('start')
  const { attemptId } = pending
  assert.deepEqual(pending, { attemptId, status: 'pending' })
  failure.reject(new Error('private provider error'))
  assert.deepEqual(await request('poll', { attemptId }), { attemptId, status: 'failed' })
  credentials.describeRecord = async () => { throw new Error('private credential error') }
  await request('list', {}, 400)
})
