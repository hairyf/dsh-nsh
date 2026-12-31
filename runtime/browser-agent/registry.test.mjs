import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

// Use the installed host dependencies, never load a user profile or call an LLM.
const bin = dirname(process.execPath)
const manifest = [process.env.DSH_PACKAGE_DIR, join(bin, 'node_modules/@deepseek-ai/dsh'),
  join(bin, '../lib/node_modules/@deepseek-ai/dsh'), join(process.env.APPDATA ?? '', 'npm/node_modules/@deepseek-ai/dsh')]
  .filter(Boolean).map(dir => join(dir, 'package.json')).find(path => existsSync(path))
const host = manifest && createRequire(manifest)
const packages = ['yaml', '@deepseek-ai/cordis', '@deepseek-ai/dsh-scope', '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-tool-registry-native', '@deepseek-ai/dsh-persona']
const missing = host && packages.find(id => {
  try { host.resolve(id); return false } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return true }
})
const skip = !host ? 'Local DSH not installed; set DSH_PACKAGE_DIR to the @deepseek-ai/dsh package directory' : missing ? `Missing DSH dependency: ${missing}` : false

test('browser child exposes only webview_browser even with agent-local CUA registration', { skip }, async () => {
  const load = id => import(id.startsWith('./') ? new URL(id, import.meta.url).href : pathToFileURL(host.resolve(id)).href)
  const [yaml, { Context }, { createScope }, tools, connection, native] = await Promise.all(packages.map(load))
  const [{ insert }] = yaml.parse(readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8'))
  const preset = insert.find(row => row.config?.id === 'browser')
  const guidance = insert.find(row => row.config?.guidance)
  const ctx = new Context()
  const scopes = []
  try {
    ctx.provide('systemPrompt', { tools() {}, section() {}, getSectionOrder: () => 0 })
    ctx.provide('attachments', { imageLimits: { maxMessageImageBytes: 1024 } })
    ctx.provide('subagents', {})
    await ctx.plugin(connection)
    await ctx.plugin(tools.default)
    await ctx.plugin(native)
    await ctx.plugin(await load(guidance.name), guidance.config)
    const presetKey = {}
    const browser = createScope(ctx, presetKey)
    scopes.push(browser)
    for (const row of preset.config.plugins) {
      const plugin = await load(row.name)
      await browser.ctx.plugin(plugin.default ?? plugin, row.config ?? {})
    }
    const child = {}
    const agentScope = createScope(ctx, child, { parent: presetKey })
    scopes.push(agentScope)
    // Mirror dsh-cua's tools.include on the Agent itself, not on its preset.
    const cua = new native.NativeToolRegistry()
    cua.register({ name: 'cua_run_code', description: 'fixture', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: () => [] }, async execute() { assert.fail('unexpected invocation') } })
    await agentScope.ctx.inject(['tools'], owner => { owner.tools.include(cua) })
    assert.deepEqual(ctx.tools.getAll({}).map(t => t.name), ['invoke_subagent'])
    assert.deepEqual(ctx.tools.getAll(child).map(t => t.name), ['webview_browser'])
    assert.equal(ctx.tools.get('cua_run_code', child), undefined)
    assert.ok(ctx.tools.get('webview_browser', child))
    const handler = ctx.connection.createSharedFetchHandler('/api')
    for (const [method, expected] of [['next', { task: null }], ['complete', { accepted: false }], ['stop', { accepted: false }]]) {
      const req = new Request(`https://test.invalid/api/browser-agent/${method}`, {
        method: 'POST', body: JSON.stringify({ sessionId: 'test' }),
      })
      const res = await handler.fetch(req, ctx.connection.browserPeer)
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), expected)
    }
  } finally {
    for (const scope of scopes.reverse()) await scope.dispose()
    await ctx.fiber.dispose()
  }
})
