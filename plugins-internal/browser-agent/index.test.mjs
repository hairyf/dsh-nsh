import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from './index.mjs'

test('guidance only appears when delegation is visible, without registering routes', () => {
  let section
  apply({
    on: () => {},
    systemPrompt: { section: value => { section = value } },
    tools: { register:()=>{}, get: (name, scope) => name === 'invoke_subagent' && scope === 'parent' },
  }, { guidance: true })
  assert.match(section.text({ scope: 'parent' }), /invoke_subagent/)
  assert.equal(section.text({ scope: 'browser' }), '')
})

function fixture(interrupt) {
  const root = { id: 'root' }
  const exec = { agent: { id: 'child' }, signal: new AbortController().signal }
  const routes = new Map()
  const tools = new Map()
  let dispose
  apply({
    on: (_, fn) => { dispose = fn },
    connection: { fetch: { register: route => routes.set(route.path, route) } },
    subagents: { rootOf: () => root, interrupt },
    tools: { register: tool => tools.set(tool.name, tool) },
    attachments: { admitPromptContent: async ([image]) => {
      assert.deepEqual(image, { type: 'image', mediaType: 'image/png', data: 'AQ==' })
      return [{ type: 'image', attachment: { id: 'saved' } }]
    } },
  })
  async function post(method, payload = {}) {
    const route = routes.get('/api/browser-agent/' + method)
    assert.deepEqual(route.methods, ['POST'])
    const response = await route.fetch(new Request('https://test.invalid' + route.path, {
      method: 'POST', body: JSON.stringify({ sessionId: root.id, ...payload }),
    }))
    return response.json()
  }
  return {post,dispose,root,exec,tools,call:(script,ctx=exec)=>tools.get('webview_browser').execute({observation:'First step',intention:'Read page',script},ctx)}
}

test('single tool uses reference fields and rejects direct parent execution',async()=>{
  const {call,exec,root,tools}=fixture()
  assert.deepEqual([...tools.keys()],['webview_browser'])
  const schema=tools.get('webview_browser').parameters
  assert.deepEqual(schema.required,['observation','intention','script'])
  assert.deepEqual(Object.keys(schema.properties),[...schema.required,'urls','upload_files'])
  await assert.rejects(call('return 1',{...exec,agent:root}),/delegated/)
})

test('step is isolated, session scoped and reports a HUD and admitted image',async()=>{
  const {call,post}=fixture()
  const pending=call('return [await page.title(),typeof process,typeof document,typeof fetch]')
  await assert.rejects(call('return 2'),/busy/)
  for(const action of ['snapshot','screenshot']){
    let job
    for(let i=0;!job&&i<200;i++){
      await new Promise(r=>setTimeout(r,5))
      const peek=await post('next',{peek:true})
      if(peek.pendingId)job=(await post('next')).task
    }
    assert.equal(job.action,action)
    assert.equal(job.intention,'Read page')
    const {activity}=await post('next',{peek:true})
    assert.equal(activity.intention,'Read page')
    assert.equal(activity.childId,'child')
    assert.equal(activity.thinking,false)
    assert.deepEqual(await post('next',{sessionId:'other',peek:true}),{pendingId:null,activity:null})
    const reply={id:job.id,ok:true,result:action==='snapshot'?{title:'Page'}:{mimeType:'image/png',base64:'AQ=='}}
    assert.equal((await post('complete',{...reply,sessionId:'other'})).accepted,false)
    assert.equal((await post('complete',reply)).accepted,true)
    assert.equal((await post('complete',reply)).accepted,false)
  }
  const [text,image]=JSON.parse(await pending)
  assert.ok(text.text.startsWith('[Browser Step 1]'))
  const summary=JSON.parse(text.text.split('\n')[1])
  assert.deepEqual(summary.result,['Page','undefined','undefined','undefined'])
  assert.equal(summary.hud.title,'Page')
  assert.equal(image.attachment.id,'saved')
  const hooks = {}
  apply({on:(event,fn)=>hooks[event]=fn,tools:{register(){}},systemPrompt:{section(){}}},{guidance:true})
  const peek = async () => (await post('next',{peek:true})).activity
  const thinking = await peek()
  assert.equal(thinking.thinking,true)
  assert.equal(thinking.childId,'child')
  assert.ok(thinking.expiresAt > Date.now()+59000)
  hooks['subagent/end']({parentSessionId:'root',id:'other'})
  assert.deepEqual(await peek(),thinking)
  const emit=(id,type)=>hooks['agent/assistant-stream']({agent:{session:{id}},frame:{type:'chunk',chunk:{type}}})
  emit('root','reasoning-delta')
  emit('other','reasoning-delta')
  assert.notEqual((await peek()).reasoning,true)
  emit('child','reasoning-delta')
  assert.deepEqual(await peek(),{...thinking,reasoning:true})
  emit('child','block-end')
  assert.deepEqual(await peek(),{...thinking,reasoning:false})
  hooks['subagent/end']({parentSessionId:'root',id:'child'})
  assert.equal(await peek(),null)
})

// Drive the real QuickJS facade and queue with a deterministic in-memory pane.
async function simulate(script) {
  const {call,post,dispose}=fixture()
  const actions=[]
  let done=false, version=0
  const pending=call(script).finally(()=>{done=true})
  try {
    while(!done){
      await new Promise(resolve=>setImmediate(resolve))
      const {task}=await post('next')
      if(!task)continue
      actions.push(task.action)
      if(task.action==='snapshot')version++
      const result=task.action==='screenshot'?{mimeType:'image/png',base64:'AQ=='}:
        {title:`Page ${version}`,url:'https://test.invalid'}
      await post('complete',{id:task.id,ok:true,result})
    }
    const [text,image]=JSON.parse(await pending)
    return {actions,image,summary:JSON.parse(text.text.split('\n')[1])}
  } finally {dispose()}
}

test('contiguous URL/title/HUD and screenshot requests reuse one pane observation per step',async()=>{
  const first=await simulate('return [await page.url(),await page.title()]')
  assert.deepEqual(first.actions,['snapshot','screenshot'])
  assert.deepEqual(first.summary.result,['https://test.invalid','Page 1'])
  const next=await simulate('await page.goto("https://test.invalid");await page.title();await page.url();await page.screenshot();await page.screenshot()')
  assert.deepEqual(next.actions,['navigate','snapshot','screenshot'])
  assert.equal(next.image.attachment.id,'saved')
})

test('mutation invalidates both screenshot and snapshot before final HUD',async()=>{
  const step=await simulate('await page.title();await page.screenshot();await page.locator("button").click();return await page.title()')
  assert.deepEqual(step.actions,['snapshot','screenshot','locator','snapshot','screenshot'])
  assert.equal(step.summary.result,'Page 2')
  assert.equal(step.summary.hud.title,'Page 2')
  assert.equal(step.image.attachment.id,'saved')
})

test('a cached observation never authorizes navigation to another origin',async()=>{
  const step=await simulate('await page.url();const url="https://other.invalid";await page.goto(url)')
  assert.deepEqual(step.actions,['snapshot'])
  assert.match(step.summary.error,/NAVIGATION_NEEDS_PERMISSION/)
})

test('stop targets only the current child, cancels claimed RPCs and fences later steps',async()=>{
  const calls=[]
  const {call,exec,post}=fixture((...args)=>calls.push(args))
  exec.agent.id='active-child'
  const pending=call('await page.title();await page.mouse.click(1,1)')
  const cancelled=assert.rejects(pending,{name:'AbortError'})
  let task
  for(let i=0;!task && i<200;i++){
    await new Promise(resolve=>setTimeout(resolve,5))
    task=(await post('next')).task
  }
  assert.equal(task.action,'snapshot')
  const childId=exec.agent.id
  for(const body of [{childId:'root'},{childId:'other'},{sessionId:'other',childId},{}]){
    assert.deepEqual(await post('stop',body),{accepted:false})
  }
  assert.deepEqual(await post('stop',{childId}),{accepted:true})
  await cancelled
  assert.deepEqual(await post('next',{peek:true}),{pendingId:null,activity:null})
  assert.deepEqual(await post('complete',{id:task.id,ok:true}),{accepted:false})
  assert.deepEqual(await post('stop',{childId}),{accepted:false})
  await assert.rejects(call('return 1'),{name:'AbortError'})
  assert.deepEqual(calls,[[childId,{kind:'user'}]])
})

test('stop also interrupts thinking without a pending RPC; failure leaves activity intact',async()=>{
  let attempts=0
  const {call,exec,post}=fixture(()=>{if(++attempts===1)throw Error('unavailable')})
  exec.agent.id='thinking-child'
  await call('throw Error("no RPC")')
  const body={childId:exec.agent.id}
  assert.equal((await post('next',{peek:true})).activity.thinking,true)
  assert.deepEqual(await post('stop',body),{accepted:false})
  assert.equal((await post('next',{peek:true})).activity.thinking,true)
  assert.deepEqual(await post('stop',body),{accepted:true})
  assert.equal((await post('next',{peek:true})).activity,null)
  await assert.rejects(call('return 1'),{name:'AbortError'})
})

test('script limits and nested locator calls',async()=>{
  const {runScript}=await import('./script.mjs')
  const signal=new AbortController().signal
  const run=script=>runScript(script,async(action,args)=>({value:[action,args.method,args.chain.length]}),signal,500)
  assert.deepEqual(await run('return await page.getByRole("link").first().innerText()'),['locator','innerText',2])
  await assert.rejects(run('return "x".repeat(11000)'),/OUTPUT_TOO_LARGE/)
  await assert.rejects(run('while(true){}'))
})

test('desktop fallback stays blocked across child deliveries, not new user tasks', async () => {
  const hooks = {}, agent = {}, next = () => ({kind:'allow'})
  apply({on:(event,fn)=>hooks[event]=fn,tools:{register(){}},systemPrompt:{section(){}}},{guidance:true})
  const run = (name,owner=agent) => hooks['tools/pre-execute']({agent:owner,name,arguments:{TypeName:'browser'}},next)
  const deliver = kind => hooks['agent/pre-step']({agent,messages:[{source:{kind}}]},next)
  await run('invoke_subagent')
  await deliver('subagent')
  assert.equal((await run('cua_run_code')).kind,'deny')
  assert.equal((await run('cua_run_code',{})).kind,'allow')
  assert.equal((await run('send_message')).kind,'allow')
  await deliver('user')
  assert.equal((await run('cua_run_code')).kind,'allow')
})
