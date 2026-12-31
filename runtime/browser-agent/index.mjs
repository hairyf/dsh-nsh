import { randomUUID } from 'node:crypto'
import { reference } from './reference.mjs'
import { registerDelegation } from './delegate.mjs'
import { runScript } from './script.mjs'

export const name = 'nsh-browser-agent'
export const inject = ['connection','tools','subagents','attachments','systemPrompt']
const spec = reference.tools.find(t=>t.name==='default_api:webview_browser')
const fields = Object.entries(spec.parameters)
const parameters = {
  type:'object', additionalProperties:false,
  properties:Object.fromEntries(fields.map(([key,{required,...schema}])=>[key,schema])),
  required:fields.filter(([,schema])=>schema.required).map(([key])=>key),
}
const adaptation = 'DSH adapter: use inherited model/workspace, send_message by child name. No staged files, extra tabs, network logs, dialog control, frames or MCP resources. Use only the embedded webview_browser via the browser child. If blocked, report the blocker and stop. Never request external browser, desktop, computer-use, shell or CUA access as a fallback. Only the current visible pane is available. No independent host facts message; report only observed evidence.'
// Both presets import this module. Keep only short-lived, public progress, never scripts or form data.
const activity = new Map()
// Stop fences live until DSH settles this activation. New conversations use new ids.
const stopped = new Set()
function publish(sessionId, childId, intention, thinking) {
  const event = {id: thinking ? childId : randomUUID(), childId, thinking,
    intention: intention.trim().slice(0,240), expiresAt:Number.MAX_SAFE_INTEGER}
  activity.set(sessionId,event)
  if (activity.size > 128) activity.delete(activity.keys().next().value)
  return event
}
export function apply(ctx, config) {
  if (config?.guidance) {
    // Subagent deliveries can start another turn. Reset only on new user input.
    const delegated = new WeakSet()
    ctx.on('agent/pre-step', async ({agent,messages},next)=>{
      if (messages.some(m=>m.source.kind==='user')) delegated.delete(agent)
      return next()
    })
    ctx.on('tools/pre-execute', async (exec,next)=>{
      if (exec.agent && exec.name==='invoke_subagent' && exec.arguments?.TypeName==='browser') delegated.add(exec.agent)
      if (exec.name==='cua_run_code' && delegated.has(exec.agent)) {
        return {kind:'deny',reason:'Embedded browser task: report the blocker instead of requesting desktop access.'}
      }
      return next()
    },true)
    // Only the matching browser child can change the chat reasoning indicator.
    // Never forward the content of a reasoning chunk to the pane.
    ctx.on('agent/assistant-stream', ({agent,frame})=>{
      const childId=agent.session.id
      for(const event of activity.values()) {
        if(event.childId!==childId)continue
        const chunk=frame.type==='chunk' ? frame.chunk : null
        if(chunk?.type==='reasoning-delta') event.reasoning=true
        else if(!chunk || ['block-end','block-start','text-delta','tool-call-delta'].includes(chunk.type)) event.reasoning=false
      }
    },{global:true})
    ctx.on('dispose',()=>activity.clear())
    // The runtime routes settlement to the root, not the browser preset scope.
    ctx.on('subagent/end', ({parentSessionId,id}) => {
      stopped.delete(id)
      if (activity.get(parentSessionId)?.childId === id) activity.delete(parentSessionId)
    })
    registerDelegation(ctx,(sessionId,id,role)=>{
      const current = activity.get(sessionId)
      if (!current || current.expiresAt <= Date.now() || current.thinking) publish(sessionId,id,role,true)
    })
    ctx.systemPrompt.section({name:'nsh:browser-delegation', order:500,
      text:({scope})=>scope && ctx.tools.get('invoke_subagent',scope) ? reference.browser.description_verbatim+'\n'+adaptation : ''})
    return
  }
  // The preset's native registry filters at agent scope, including locally added tools.
  // One outstanding operation per root; never redeliver a claimed mutation.
  const pending = new Map()
  ctx.on('dispose', () => {
    for (const job of pending.values()) job.finish(new Error('Browser plugin stopped'))
  })

  function request(sessionId, action, args, signal) {
    signal.throwIfAborted()
    if (pending.has(sessionId)) throw new Error('Browser busy; wait for the current operation')
    const timeout = 45000
    const task = { id: randomUUID(), sessionId, action, args, intention:activity.get(sessionId)?.intention, expiresAt: Date.now() + timeout }
    return new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason)
      const timer = setTimeout(() => finish(new Error('Browser timed out; check the pane before retrying')), timeout)
      function finish(error, result) {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        pending.delete(sessionId)
        if (error) reject(error)
        else resolve(result)
      }
      signal.addEventListener('abort', abort, { once: true })
      pending.set(sessionId, { task, finish, claimed: false })
    })
  }

  const running = new Map()
  for (const method of ['next', 'complete', 'stop']) {
    ctx.connection.fetch.register({
      path: `/api/browser-agent/${method}`,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(req) {
        const body = await req.json().catch(() => null)
        if (typeof body?.sessionId !== 'string' || !body.sessionId) return Response.json({ error: 'Missing sessionId' }, { status: 400 })
        if (method === 'stop') {
          const {sessionId, childId} = body
          const current = activity.get(sessionId)
          if (!childId || childId === sessionId || current?.childId !== childId || current.expiresAt <= Date.now()) {
            return Response.json({accepted:false})
          }
          // Connection restricts exact routes to owner peers. Dispatch only to
          // the child recorded by delegation or the live browser tool.
          stopped.add(childId)
          try {
            ctx.subagents.interrupt(childId, {kind:'user'})
          } catch {
            stopped.delete(childId)
            return Response.json({accepted:false})
          }
          if (activity.get(sessionId) === current) activity.delete(sessionId)
          const step = running.get(sessionId)
          if (step?.childId === childId) step.controller.abort()
          return Response.json({accepted:true})
        }
        const job = pending.get(body.sessionId)
        const live = job && Date.now() < job.task.expiresAt
        if (method === 'next') {
          if (body.peek === true) {
            const event = activity.get(body.sessionId)
            return Response.json({ pendingId: live && !job.claimed ? job.task.id : null,
              activity: event?.expiresAt > Date.now() ? event : null })
          }
          if (!live || job.claimed) return Response.json({ task: null })
          job.claimed = true
          return Response.json({ task: job.task })
        }
        if (!live || !job.claimed || body.id !== job.task.id || typeof body.ok !== 'boolean') return Response.json({ accepted: false })
        if (body.ok) job.finish(null, body.result ?? null)
        else job.finish(new Error(typeof body.error === 'string' ? body.error.slice(0, 1000) : 'Browser action failed'))
        return Response.json({ accepted: true })
      },
    })
  }

  const steps = new WeakMap()
  ctx.tools.register({
    name:'webview_browser', parameters,
    description:spec.description+'\n'+adaptation+' Script isolation uses QuickJS WASM. Navigation is approved by origin in the pane. HTTP response status is unavailable.',
    output:{schema:{type:'string'},render:(_,value)=>JSON.parse(value)},
    async execute(args,exec) {
      const root=ctx.subagents.rootOf(exec.agent)
      if(root===exec.agent)throw Error('Only delegated browser children may operate the pane')
      if(!args || parameters.required.some(k=>typeof args[k]!=='string'||!args[k].trim()) || Object.keys(args).some(k=>!Object.hasOwn(parameters.properties,k)))throw Error('Invalid browser arguments')
      if(args.upload_files?.length)throw Error('File staging unavailable')
      const origins=new Set()
      function origin(raw){const u=new URL(raw);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Invalid URL');return u.origin}
      for(const url of args.urls??[])origins.add(origin(url))
      for(const match of args.script.matchAll(/page\.goto\(\s*(['"])(.*?)\1/g))origins.add(origin(match[2]))
      if(running.has(root.id))throw Error('Browser busy')
      if(stopped.has(exec.agent.id))throw new DOMException('Browser child stopped','AbortError')
      const controller=new AbortController()
      running.set(root.id,{childId:exec.agent.id,controller})
      const progress = publish(root.id,exec.agent.id,args.intention,false)
      const step=(steps.get(exec.agent)??0)+1
      steps.set(exec.agent,step)
      const signal=AbortSignal.any([exec.signal,controller.signal,AbortSignal.timeout(60000)])
      const send=(action,data={})=>request(root.id,action,data,signal)
      // Only contiguous observations share a result. Every other RPC (including
      // waits and possible navigation) starts a fresh view, even if it fails.
      let snapshot, image, mutations=0
      async function observe(){
        signal.throwIfAborted()
        return snapshot ??= await send('snapshot')
      }
      async function capture(){
        signal.throwIfAborted()
        if(image)return {captured:true}
        const result=await send('screenshot')
        if(result?.mimeType!=='image/png'||typeof result.base64!=='string')throw Error('Expected PNG screenshot')
        ;[image]=await ctx.attachments.admitPromptContent([{type:'image',mediaType:'image/png',data:result.base64}])
        return {captured:true}
      }
      try {
        const summary={}
        try {
          summary.result=await runScript(args.script,async(action,data)=>{
            if(action==='navigate'&&!origins.has(origin(data.url)))throw Error('NAVIGATION_NEEDS_PERMISSION')
            if(['click','dblclick','fill','check','uncheck','selectOption'].includes(data.method)&&++mutations>15)throw Error('ACTION_FAILED: mutation limit')
            if(action==='snapshot')return observe()
            if(action==='screenshot')return capture()
            snapshot=undefined
            image=undefined
            return send(action,data)
          },signal)
        } catch(e){signal.throwIfAborted();summary.error=String(e).slice(0,1000)}
        if(!summary.error || mutations){
          try { summary.hud=await observe() } catch(e){summary.hudError=String(e)}
          if(summary.hud&&summary.hud.url!=='about:blank'&&!image)try{await capture()}catch(e){summary.captureError=String(e)}
        }
        signal.throwIfAborted()
        const text='[Browser Step '+step+']\n'+JSON.stringify(summary)
        return JSON.stringify([{type:'text',text},...(image?[image]:[])])
      } finally {
        progress.thinking=true
        // The next step can be minutes away. Only child settlement, stop or
        // plugin disposal retires this display state, not the script deadline.
        progress.expiresAt=Number.MAX_SAFE_INTEGER
        running.delete(root.id)
      }
    },
  })
}
