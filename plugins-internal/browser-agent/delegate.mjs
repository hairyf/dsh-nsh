import { reference } from './reference.mjs'

// Keep DSH's own send_message tool: it addresses a continuable activation by
// its model-facing name, not the SessionId exposed as conversationId.
export function registerDelegation(ctx, onStart = () => {}) {
  const spec = reference.parent.invoke_subagent
  const { required_fields_inferred: required, ...parameters } = spec.parameters
  ctx.tools.register({
    name: spec.name,
    description: `${spec.returns.description_verbatim} Only TypeName="browser" is available here. Model is a preference: the DSH browser inherits the session model. Omit Workspace. Never switch to computer use, Chrome, or shell if blocked. For follow-ups use DSH send_message({agent: name, message: "..."}) with the returned name when available.`,
    parameters: { ...parameters, required, additionalProperties: false },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: { conversationId: { type: 'string' }, name: { type: 'string' } },
        required: ['conversationId', 'name'],
      },
      render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!exec.agent || ctx.subagents.rootOf(exec.agent) !== exec.agent) throw new Error('Browser delegation requires a root agent')
      if (!args || args.TypeName !== 'browser' || Object.keys(args).some(key => !Object.hasOwn(parameters.properties, key))) {
        throw new Error('Expected TypeName browser and declared arguments only')
      }
      for (const field of required) {
        if (typeof args[field] !== 'string' || !args[field].trim()) throw new Error(`Missing ${field}`)
      }
      if (args.Model !== undefined && !parameters.properties.Model.enum.includes(args.Model)) throw Error('Invalid Model')
      if (args.Workspace !== undefined && args.Workspace !== 'inherit') throw new Error('DSH browser supports only inherited Workspace')
      const provider = ctx.subagents.getProvider('spawn')
      if (!provider?.continuable || provider.inheritsParentContext !== false || !provider.capabilities.agentPreset) {
        throw new Error('Browser delegation requires an independent DSH spawn provider with preset support')
      }
      const started = await ctx.subagents.startActivation({
        provider: 'spawn', agentPreset: 'browser', parent: exec.agent,
        label: args.Role, prompt: [{ type: 'text', text: args.Prompt }],
        maxDepth: ctx.subagents.resolveMaxDepth(), signal: exec.signal, delivery: 'parent',
      })
      onStart(exec.agent.id, started.childId, args.Role)
      return { conversationId: started.childId, name: started.name }
    },
  })
}
