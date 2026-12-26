import quickJS from './quickjs.cjs'

// Only JSON crosses the separate QuickJS heap. Never evaluate model code in Node or the page.
const facade = `
const queue=[], pending=new Map(); let serial=0, output;
function rpc(action,args={}) {
  return new Promise((resolve,reject)=>{const id=++serial; pending.set(id,{resolve,reject}); queue.push({id,action,args})})
}
function reply(id,data){const p=pending.get(id);pending.delete(id);p.resolve(data)}
const locators=['locator','getByText','getByRole','getByLabel','getByPlaceholder','getByAltText','getByTitle','getByTestId'];
function locator(chain){
  const obj={chain};
  for(const method of [...locators,'first','last','nth','filter','and','or'])obj[method]=(...args)=>locator([...chain,{method,args}]);
  for(const method of 'click dblclick hover dragTo fill clear press check uncheck selectOption scrollIntoViewIfNeeded waitFor textContent allTextContents innerText allInnerTexts innerHTML inputValue getAttribute boundingBox count isVisible isChecked isDisabled isEditable ariaSnapshot formSchema highlight comment'.split(' '))
    obj[method]=(...args)=>rpc('locator',{chain,method,args}).then(r=>r.value);
  obj.all=async()=>Array.from({length:await obj.count()},(_,i)=>obj.nth(i));return obj;
}
const page={mouse:{},keyboard:{}};
page.context=()=>({pages:()=>[page]});
page.bringToFront=async()=>{};
for(const method of locators)page[method]=(...args)=>locator([{method,args}]);
for(const method of ['content','viewportSize','formSchema','fillForm','waitForLoadState','waitForURL','ariaSnapshot'])page[method]=(...args)=>rpc('page',{method,args}).then(r=>r.value);
for(const method of ['click','move','down','up','wheel'])page.mouse[method]=(...args)=>rpc('mouse',{method,args}).then(r=>r.value);
for(const method of ['press','type','insertText'])page.keyboard[method]=(...args)=>rpc('keyboard',{method,args}).then(r=>r.value);
for(const method of ['title','url'])page[method]=async()=>(await rpc('snapshot'))[method];
page.goBack=()=>rpc('back');page.goForward=()=>rpc('forward');page.reload=()=>rpc('reload');
page.goto=async url=>{await rpc('navigate',{url});const r=await rpc('snapshot');return {url:()=>r.url,status:()=>null,statusText:()=>'',ok:()=>!!r.url}};
page.screenshot=()=>rpc('screenshot');
`
const allowed = new Set(['navigate','snapshot','back','forward','reload','screenshot','locator','mouse','keyboard','page'])
export async function runScript(script,dispatch,signal,timeout=60000) {
  if(typeof script!=='string'||!script.trim()||script.length>65536)throw Error('SCRIPT_ERROR: invalid script')
  const engine=await quickJS(), vm=engine.newContext(), deadline=Date.now()+timeout
  vm.runtime.setMemoryLimit(16*1024*1024)
  vm.runtime.setMaxStackSize(512*1024)
  let slice
  vm.runtime.setInterruptHandler(()=>Date.now()>Math.min(slice,deadline)||signal.aborted)
  function evaluate(src){
    const handle=vm.unwrapResult(vm.evalCode(src))
    try{return vm.getString(handle)}finally{handle.dispose()}
  }
  try {
    slice=Date.now()+1000
    evaluate(facade+`\n(async()=>{\n${script}\n})().then(value=>output={value:value??null},e=>output={error:String(e)});''`)
    for(let i=0;i<=80;i++){
      signal.throwIfAborted()
      if(Date.now()>deadline)throw Error('SCRIPT_ERROR: timeout')
      slice=Date.now()+1000
      vm.unwrapResult(vm.runtime.executePendingJobs(500))
      const raw=evaluate('JSON.stringify({output,job:queue.shift()})')
      if(Buffer.byteLength(raw)>65536)throw Error('OUTPUT_TOO_LARGE')
      const {output,job}=JSON.parse(raw)
      if(output){
        if(output.error)throw Error('SCRIPT_ERROR: '+output.error)
        if(job||evaluate('String(pending.size)')!=='0')throw Error('SCRIPT_ERROR: await every page call')
        if(Buffer.byteLength(JSON.stringify(output.value))>10240)throw Error('OUTPUT_TOO_LARGE')
        return output.value
      }
      if(!job||!Number.isSafeInteger(job.id)||!allowed.has(job.action))throw Error('SCRIPT_ERROR: unsupported operation')
      const value=await dispatch(job.action,job.args)
      slice=Date.now()+1000
      evaluate(`reply(${job.id},JSON.parse(${JSON.stringify(JSON.stringify(value??null))}));''`)
    }
    throw Error('SCRIPT_ERROR: too many operations')
  } finally { vm.dispose() }
}
