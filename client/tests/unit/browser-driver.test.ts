import { expect, test } from 'bun:test';
import { destination, drive, type BrowserTask } from '../../app/features/browser/browser-driver';
import { browserPage } from '../../app/features/browser/browser-page';

test('browser accepts arbitrary sites without granting non-web schemes', () => {
  expect(destination('www.baidu.com')).toBe('https://www.baidu.com/');
  expect(destination('http://internal:8080/test')).toBe('http://internal:8080/test');
  expect(destination('localhost:3000')).toBe('http://localhost:3000/');
  expect(destination('[::1]:8000')).toBe('http://[::1]:8000/');
  expect(destination('例子.测试')).toStartWith('https://');
  expect(destination('find this')).toContain('search?q=find%20this');
  for (const raw of ['file:///test','javascript:alert(1)','https://user:pass@example.org','data:text/plain,hello']) expect(destination(raw)).toBe('');
  expect(()=>new Function(browserPage)).not.toThrow();
});

function fixture() {
  const calls:unknown[]=[];
  const task:BrowserTask={id:'1',sessionId:'chat',action:'click',args:{ref:'e1'},expiresAt:Date.now()+10000};
  const ctx={store:{activeSessionId:()=> 'chat',addDraftComment:(v:unknown)=>calls.push(v)},
    url:'https://example.org/',title:'Page',native:true,current:()=>true,navigate:(v:string)=>calls.push(v),
    page:{evaluate:async()=>({value:task.action==='comment'?'heading':{x:12,y:20}}),measure:async()=>({bounds:{size:{width:100,height:100}}}),sendInput:(v:unknown)=>calls.push(v)}};
  return {task,ctx:ctx as unknown as Parameters<typeof drive>[1],calls};
}

test('browser checks active session and expiry before dispatch',async()=>{
  const {task,ctx,calls}=fixture();
  for (const patch of [{sessionId:'other'},{expiresAt:0},{action:'evaluate'},{action:'navigate',args:{url:'file:///test'}}]) {
    await expect(drive({...task,...patch},ctx)).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
  await drive(task,ctx);
  expect(calls).toEqual([{type:'click',x:12,y:20}]);
});

test('a change during evaluation cancels native input', async()=>{
  const {task,ctx,calls}=fixture();
  let active = true;
  ctx.current = () => active;
  ctx.page!.evaluate = async () => { active = false; return { value: {x:12,y:20} }; };
  await expect(drive(task,ctx)).rejects.toThrow('Browser changed');
  expect(calls).toHaveLength(0);
});

test('web comment carries native URL and selected text into the draft', async()=>{
  const {task,ctx,calls}=fixture();
  task.action='comment'; task.args.comment='Change this';
  await drive(task,ctx);
  expect(calls).toEqual([{kind:'browser',title:'Page',url:ctx.url,text:'heading',comment:'Change this'}]);
});

test('locator Enter sends one WebView key only after focus, never on failed focus',async()=>{
  const {task,ctx,calls}=fixture();
  task.action='locator';task.args={method:'press',args:['Enter'],chain:[{method:'getByRole',args:['textbox']}]};
  ctx.page!.evaluate=async()=>({value:false});
  await expect(drive(task,ctx)).rejects.toThrow('not focused');
  expect(calls).toHaveLength(0);
  ctx.page!.evaluate=async()=>({value:true});
  await drive(task,ctx);
  expect(calls).toEqual([{type:'key',key:'Enter'}]);
});

function typingFixture(text:string) {
  const {task,ctx,calls}=fixture();
  task.action='locator';task.args={method:'fill',args:[text],chain:[{method:'locator',args:['input']}]};
  const steps:{index:number;last:boolean;text:string;at:number}[]=[];
  ctx.page!.evaluate=async script=>{
    const window={__dshPage(action:string,data:any){
      const part=action==='inputPart'?data:data.part;
      steps.push({index:part.index,last:part.last,text:data.text??data.args[0],at:Date.now()});
      return null;
    }};
    return {value:new Function('window','location','return '+script)(window,new URL(ctx.url))};
  };
  return {task,ctx,calls,steps};
}

test('short searches wait for cursor travel then send one Unicode code point per inputPart',async()=>{
  const text='查询下周上海到北京的高铁票价🚄';
  const {task,ctx,calls,steps}=typingFixture(text);
  await drive(task,ctx);
  expect(steps.map(s=>s.text)).toEqual(['',...text]);
  expect(steps[1].at-steps[0].at).toBeGreaterThanOrEqual(240);
  expect(steps.map(s=>s.index)).toEqual(steps.map((_,i)=>i));
  expect(steps.filter(s=>s.last)).toEqual([steps.at(-1)!]);
  expect(calls).toHaveLength(0);
});

test('long keyboard input is bounded and lossless',async()=>{
  const text='中文'.repeat(5000);
  const {task,ctx,steps}=typingFixture(text);
  task.action='keyboard';task.args={method:'type',args:[text]};
  await drive(task,ctx);
  expect(steps.length).toBeLessThanOrEqual(41);
  expect(steps.map(s=>s.text).join('')).toBe(text);
  task.args.args=[text+'字'];
  await expect(drive(task,ctx)).rejects.toThrow('Input too large');
});

test('canceling during cursor travel prevents even the first character',async()=>{
  const {task,ctx,steps}=typingFixture('查');
  const pending=drive(task,ctx);
  await Promise.resolve();
  ctx.current=()=>false;
  await expect(pending).rejects.toThrow('canceled');
  expect(steps.map(s=>s.text)).toEqual(['']);
});

test('screenshot keeps luminance local',async()=>{
  const {task,ctx,calls}=fixture();task.action='screenshot';
  Object.assign(ctx.store,{backend:{captureWebviewPng:()=>JSON.stringify({dataUrl:'data:image/png;base64,AAAA',luminanceGrid:[42]})}});
  ctx.onLuminance=grid=>calls.push(grid);
  expect(await drive(task,ctx)).toEqual({base64:'AAAA',mimeType:'image/png'});
  expect(calls).toEqual([[42]]);
});

test('keyboard.type normalizes line endings and validates inter-key delay',async()=>{
  const {task,ctx,steps}=typingFixture('');task.action='keyboard';
  task.args={method:'type',args:['a\r\n中',{delay:-1}]};
  await expect(drive(task,ctx)).rejects.toThrow('delay');
  task.args.args=['a\r\n中',{delay:60}];
  await drive(task,ctx);
  expect(steps.map(s=>s.text)).toEqual(['','a','\n','中']);
  expect(steps[2].at-steps[1].at).toBeGreaterThanOrEqual(55);
});

test('insertText is one operation, empty keyboard input is a no-op',async()=>{
  const {task,ctx,calls}=fixture();task.action='keyboard';
  ctx.page!.evaluate=async script=>{calls.push(script);return {value:null}};
  task.args={method:'insertText',args:['输入文本']};await drive(task,ctx);
  task.args.args=[''];await drive(task,ctx);
  task.args.method='type';await drive(task,ctx);
  expect(calls).toHaveLength(1);expect(calls[0]).toContain('输入文本');
});

test('renderer preserves existing value on preparation, replaces on first fill and rejects canceled parts',()=>{
  const events:string[]=[];
  const field={isConnected:true,value:'old',focus(){},closest:()=>null,matches:(s:string)=>s.startsWith('textarea,input'),
    scrollIntoView(){},contains:()=>true,getBoundingClientRect:()=>({width:20,height:20,left:0,top:0,right:20,bottom:20}),
    dispatchEvent:(e:Event)=>{events.push(e.type);return true}};
  const doc={activeElement:field,querySelectorAll:()=>[field],elementFromPoint:()=>field,
    createElement:()=>({style:{},append(){},attachShadow:()=>({append(){}})})};
  const win:any={};
  new Function('window','top','document','addEventListener','innerWidth','innerHeight','getComputedStyle','KeyboardEvent',browserPage)(win,win,doc,()=>{},800,600,()=>({visibility:'visible'}),Event);
  const run=win.__dshPage,part={id:'A',index:0,last:false};
  const prepare=()=>run('locator',{method:'fill',args:[''],chain:[{method:'locator',args:['input']}],part});
  const first=()=>run('inputPart',{id:'A',index:1,last:true,text:'新'});
  prepare();expect(field.value).toBe('old');expect(events).toEqual([]);
  run('activity',{intention:''});expect(first).toThrow('interrupted');expect(field.value).toBe('old');
  prepare();first();expect(field.value).toBe('新');expect(events).toEqual(['input','change']);
  run('locator',{method:'clear',args:[],chain:[{method:'locator',args:['input']}]});expect(field.value).toBe('');
  events.length=0;
  run('keyboard',{method:'type',args:[''],part:{...part,typeKeys:true}});
  run('inputPart',{id:'A',index:1,last:true,text:'a'});
  expect(events).toEqual(['keydown','input','change','keyup']);
});
