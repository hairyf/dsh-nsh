import test from 'node:test'
import assert from 'node:assert/strict'
import { registerDelegation } from './delegate.mjs'
import { reference } from './reference.mjs'

const args = { TypeName: 'browser', Role: 'Browser Operator', Prompt: 'Find the exact label A01.' }
function setup() {
  const root = { id: 'parent' }
  const calls = []
  const tools = []
  const provider = { continuable: true, inheritsParentContext: false, capabilities: { agentPreset: true } }
  registerDelegation({
    tools: { register: tool => tools.push(tool) },
    subagents: {
      rootOf: () => root,
      resolveMaxDepth: () => 1,
      getProvider: id => id === 'spawn' ? provider : undefined,
      async startActivation(spec) {
        calls.push(spec)
        return { childId: 'session-1', name: 'river' }
      },
    },
  })
  assert.deepEqual(tools.map(t => t.name), ['invoke_subagent'])
  return { tool: tools[0], calls, provider, exec: { agent: root, signal: new AbortController().signal } }
}

test('maps reference fields to an independent DSH spawn with parent delivery', async () => {
  const { tool, calls, exec } = setup()
  const schema = reference.parent.invoke_subagent.parameters
  assert.deepEqual(tool.parameters.properties, schema.properties)
  assert.deepEqual(tool.parameters.required, schema.required_fields_inferred)
  const value = await tool.execute({ ...args, Model: 'flash' }, exec)
  assert.deepEqual(value, { conversationId: 'session-1', name: 'river' })
  assert.deepEqual(JSON.parse(tool.output.render(args, value)[0].text), value)
  assert.deepEqual(calls, [{ provider: 'spawn', agentPreset: 'browser', parent: exec.agent,
    label: args.Role, prompt: [{ type: 'text', text: args.Prompt }], maxDepth: 1,
    signal: exec.signal, delivery: 'parent' }])
})

test('rejects unsupported routes, malformed inputs, nesting and cancellation before spawn', async () => {
  const { tool, calls, exec, provider } = setup()
  for (const delta of [{ TypeName: 'other' }, { Model: 'invalid' }, { Workspace: 'share' }, { Prompt: ' ' }, { Role: null }, { agentPreset: 'standard' }]) {
    await assert.rejects(tool.execute({ ...args, ...delta }, exec))
  }
  await assert.rejects(tool.execute(args, { ...exec, agent: {} }), /root agent/)
  await assert.rejects(tool.execute(args, { ...exec, signal: AbortSignal.abort() }), { name: 'AbortError' })
  provider.inheritsParentContext = true
  await assert.rejects(tool.execute(args, exec), /independent/)
  assert.equal(calls.length, 0)
})
