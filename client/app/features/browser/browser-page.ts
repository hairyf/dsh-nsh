// Executes in the untrusted page. Only user-selected excerpts can enter a draft;
// native input, navigation and screenshots are never dispatched by page messages.
export const browserPage = String.raw`(() => {
  if (window !== top || window.__dshPage) return;
  const documentId = Math.random().toString(36).slice(2);
  const refs = new Map(), ids = new WeakMap(); let sequence = 0, inspect = false, chosen, hover, timer, zh;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
  const root = host.attachShadow({mode:'closed'});
  const make = (tag, css, parent=root) => {
    const el = document.createElement(tag); el.style.cssText=css; parent.append(el); return el;
  };
  const box = make('div','display:none;position:fixed;box-sizing:border-box;border:2px solid #4588ff;border-radius:3px;background:#4285ff23;pointer-events:none');
  const panel = make('div','display:none;position:fixed;box-sizing:border-box;pointer-events:auto;padding:3px;gap:3px;border:1px solid #8885;border-radius:10px;background:Canvas;color:CanvasText;color-scheme:light dark;font:12px system-ui');
  const mount = () => { if(!host.isConnected) document.documentElement.append(host); };
  const px = n => n+'px';
  // Keep activity separate from the picker so hiding it never clears a user selection.
  const hud=make('div','display:none;position:fixed;inset:0;overflow:hidden;pointer-events:none;user-select:none');
  const outline=make('div','position:absolute;opacity:0;border-radius:7px;box-shadow:0 0 0 2px #758aff,0 0 14px #616bff55;background:#829aff24',hud);
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  let active=false,flash,typing;
  const direction=(x,y)=>Math.abs(x)>Math.abs(y)?(x<0?'left':'right'):(y<0?'up':'down');
  // Approximate local brightness without capturing or transferring page pixels.
  const darkAt=(x,y)=>{
    let light=0,remaining=1;
    for(let el=document.elementFromPoint(x,y);el&&remaining>.01;el=el.parentElement){
      const color=getComputedStyle(el).backgroundColor;
      if(!color.startsWith('rgb'))continue;
      const [r,g,b,a=1]=color.match(/[\d.]+/g).map(Number);
      light+=remaining*a*(.2126*r+.7152*g+.0722*b);remaining*=1-a;
    }
    return light+255*remaining<128;
  };
  const hint=(x,y,mode)=>{
    if(active)window.nsh?.postMessage(JSON.stringify({kind:'dsh-target',x:x/innerWidth,y:y/innerHeight,mode,dark:darkAt(x,y)}));
  };
  const scrollHud=(x,y)=>{if(x||y)hint(mx,my,direction(x,y));};
  const moveHud=(el,x,y,mode)=>{
    if(!active||!el)return;
    const r=el.getBoundingClientRect();
    const cx=x??r.left+r.width/2,cy=y??r.top+r.height/2;
    const icon=mode==='key'?'key':['click','down','check','uncheck'].includes(mode)?'click':'pointer';
    if(icon!=='key'){mx=cx;my=cy;}
    hint(cx,cy,icon);
    flash?.cancel();
    if(icon!=='key'||reduced)return;
    mount();hud.style.display='block';
    if(r&&r.width&&r.height&&el!==document.body&&el!==document.documentElement){
      Object.assign(outline.style,{left:px(r.left),top:px(r.top),width:px(r.width),height:px(r.height)});
      flash=outline.animate?.([{opacity:1},{opacity:1,offset:.55},{opacity:0}],900);
    }
  };
  const activity=intention=>{
    active=!!intention;
    if(!active){typing=null;flash?.cancel();hud.style.display='none';}
    return true;
  };
  const draw = el => {
    if(!el?.isConnected) { box.style.display='none'; return; }
    mount(); const r=el.getBoundingClientRect();
    Object.assign(box.style,{display:'block',left:px(r.left),top:px(r.top),width:px(r.width),height:px(r.height)});
    if(chosen){
      panel.style.left=px(Math.max(4,Math.min(r.left,innerWidth-panel.offsetWidth-6)));
      panel.style.top=px(Math.max(4,Math.min(r.bottom+5,innerHeight-panel.offsetHeight-6)));
    }
  };
  const text = el => [el.localName,el.getAttribute('aria-label'),el.getAttribute('alt'),el.title,el.innerText].filter(Boolean).join(' ').replace(/\s+/g,' ').slice(0,2000);
  const clear = () => { clearTimeout(timer); chosen=hover=null; panel.replaceChildren(); panel.style.display=box.style.display='none'; };
  const send = (comment, cancel=false) => {
    const data=JSON.stringify({kind:'dsh-selection',cancel,text:chosen?text(chosen):'',comment});
    clear(); inspect=false; window.nsh?.postMessage(data);
  };
  const button = (label, fn) => {
    const b=make('button','cursor:pointer;border:none;border-radius:7px;height:24px;padding:0 8px;white-space:pre;background:transparent;color:inherit;font:inherit',panel);
    b.onpointerenter=()=>{if(!b.style.cssFloat)b.style.background='color-mix(in srgb,currentColor 7%,transparent)'};
    b.onpointerleave=()=>{if(!b.style.cssFloat)b.style.background='transparent'};
    b.textContent=label; b.onclick=e=>{if(e.isTrusted)fn()}; return b;
  };
  const edit = () => {
    panel.replaceChildren(); panel.style.display='block';panel.style.padding='7px';panel.style.width='min(480px,95vw)';
    const field=make('textarea','box-sizing:border-box;display:block;resize:vertical;width:100%;min-height:46px;border:0;border-radius:7px;background:#8882;color:inherit;font:14px system-ui;padding:8px;margin-bottom:6px',panel);
    field.placeholder=zh?'添加评论…':'Leave a comment'; field.maxLength=4000;
    button(zh?'取消':'Cancel',()=>send('',true));
    const submit=()=>{if(field.value.trim())send(field.value.trim())};
    const add=button(zh?'添加评论':'Add Comment',submit); add.style.cssText+=';float:right;background:#296adb;color:white';
    field.onkeydown=e=>{if(e.isTrusted && !e.isComposing && e.key==='Enter' && !e.shiftKey){e.preventDefault();submit()}};
    draw(chosen); field.focus();
  };
  addEventListener('pointermove',e=>{if(inspect&&!chosen&&e.target!==host)draw(hover=e.target)},true);
  addEventListener('click',e=>{
    if(e.target===host)return;
    if(!inspect){
      const link=e.target.closest?.('a[target="_blank" i]');
      if(link && /^https?:/i.test(link.href) && !link.download && !e.defaultPrevented){e.preventDefault();location.assign(link.href)}
      return;
    }
    e.preventDefault();e.stopImmediatePropagation(); if(!e.isTrusted)return;
    clear();mount();chosen=e.target; panel.style.display='flex';panel.style.padding='3px';panel.style.width='max-content';
    button(zh?'评论  C':'Comment  C',edit);
    button(zh?'引用  Ctrl+L':'Quote  Ctrl+L',()=>send(''));
    draw(chosen);
  },true);
  addEventListener('keydown',e=>{
    if(!inspect||!e.isTrusted||e.isComposing)return;
    if(e.key==='Escape')send('',true);
    else if(chosen&&e.target!==host&&e.key.toLowerCase()==='c'&&!e.ctrlKey&&!e.metaKey)edit();
    else if(chosen&&e.target!==host&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='l')send('');
    else return;
    e.preventDefault();e.stopImmediatePropagation();
  },true);
  const redraw=()=>{if(chosen||hover)draw(chosen||hover)};
  addEventListener('scroll',redraw,true);addEventListener('resize',redraw);
  const open=window.open;
  window.open=function(url,target,...rest){
    if(url && (!target||target==='_blank') && navigator.userActivation?.isActive){
      const u=new URL(url,location.href); if(/^https?:$/.test(u.protocol)){location.assign(u.href);return null}
    }
    return open.call(this,url,target,...rest);
  };
  const sensitive='input:is([type=password i],[type=file i],[autocomplete~=one-time-code i],[autocomplete~=current-password i],[autocomplete~=new-password i])';
  const disabled=el=>!!el.closest(':disabled,[aria-disabled=true],[inert]');
  const guard=el=>{
    if(!el || disabled(el) || el.matches(sensitive+',iframe,object,embed') || el.closest('label')?.control?.matches(sensitive))throw Error('Manual input required');
  };
  const visible=el=>{
    const r=el.getBoundingClientRect();return !!(r.width && r.height && getComputedStyle(el).visibility==='visible');
  };
  const editable=el=>!disabled(el)&&!el.readOnly&&!el.matches(sensitive)&&
    (el.isContentEditable || el.matches('textarea,input:not([type]),input:is([type=text],[type=search],[type=number],[type=email],[type=tel],[type=url])'));
  const str=(s,max=1024)=>{if(typeof s!=='string'||s.length>max)throw Error('Invalid string');return s};
  const norm=s=>(s||'').replace(/\s+/g,' ').trim();
  const matches=(s,q,exact=false)=>exact?norm(s)===norm(str(q)):norm(s).toLowerCase().includes(norm(str(q)).toLowerCase());
  const label=el=>el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby')||'').split(/\s+/).slice(0,8).map(id=>document.getElementById(id)?.textContent).filter(Boolean).join(' ') || Array.from(el.labels||[],l=>l.textContent).join(' ');
  const name=el=>norm(label(el)||el.getAttribute('alt')||(el.matches('input:is([type=button],[type=submit],[type=reset])')&&el.value)||el.textContent||el.title||el.placeholder).slice(0,512);
  const roles=new Map(Object.entries({button:'button',textarea:'textbox',option:'option',img:'img',main:'main',nav:'navigation',ul:'list',ol:'list',li:'listitem',table:'table',tr:'row',td:'cell',form:'form',dialog:'dialog',header:'banner',footer:'contentinfo',article:'article'}));
  const role=el=>{
    if(el.hasAttribute('role'))return el.getAttribute('role');
    if(el.matches('a[href]'))return 'link';
    if(el.matches('h1,h2,h3,h4,h5,h6'))return 'heading';
    if(el.matches('select'))return el.multiple?'listbox':'combobox';
    if(el.matches('input')){
      if(['button','submit','reset','image'].includes(el.type))return 'button';
      if(['checkbox','radio'].includes(el.type))return el.type;
      if(['hidden','file','password'].includes(el.type))return '';
      return el.type==='search'?'searchbox':el.type==='number'?'spinbutton':el.type==='range'?'slider':'textbox';
    }
    return roles.get(el.localName)||'';
  };
  const query=(chain,scope=document,depth=0,budget={left:30000,calls:200})=>{
    if(!Array.isArray(chain)||!chain.length||chain.length>16||depth>4)throw Error('Invalid locator chain');
    let list=[scope];
    const nested=(arg,root=scope)=>query(arg.chain||arg,root,depth+1,budget);
    for(const {method,args=[]} of chain){
      if(!Array.isArray(args)||args.length>2||--budget.calls<0)throw Error('Locator complexity limit');
      const [q,o={}] = args;
      if(['first','last','nth','filter','and','or'].includes(method)){
        if(list[0]===scope)throw Error('Missing selector');
        if(method==='filter'){
          if(!q||Object.keys(q).some(k=>!['hasText','hasNotText','has','hasNot','visible'].includes(k)))throw Error('Invalid filter');
          list=list.filter(el=>(q.hasText===undefined||matches(el.textContent,q.hasText)) && (q.hasNotText===undefined||!matches(el.textContent,q.hasNotText)) &&
            (q.visible===undefined||visible(el)===q.visible) && (!q.has||nested(q.has,el).length) && (!q.hasNot||!nested(q.hasNot,el).length));
        }else if(method==='and'||method==='or'){
          const other=new Set(nested(q));list=method==='and'?list.filter(el=>other.has(el)):[...new Set([...list,...other])];
        }else{
          const i=method==='first'?0:method==='last'?-1:q;
          if(!Number.isSafeInteger(i))throw Error('Invalid index');list=[list.at(i)].filter(Boolean);
        }
        continue;
      }
      str(q);
      if(!['locator','getByText','getByRole','getByLabel','getByPlaceholder','getByAltText','getByTitle','getByTestId'].includes(method))throw Error('Unsupported selector');
      const found=new Set();
      for(const root of list){
        if(--budget.calls<0)throw Error('Locator complexity limit');
        if(method==='locator'&&q.startsWith('ref=')){
          const el=refs.get(q.slice(4));if(!el?.isConnected)throw Error('Stale ref; take a new snapshot');
          if(root!==el&&root.contains(el))found.add(el);continue;
        }
        if(method==='locator'&&/(xpath=|ref=|^\/\/)/i.test(q))throw Error('Unsupported selector');
        const nodes=root.querySelectorAll(method==='locator'?q.replace(/^css=/,''):'*');
        if((budget.left-=nodes.length)<0)throw Error('Locator node limit');
        const test=s=>s!=null&&matches(s,q,o.exact);
        for(const el of nodes){
          if(el===host)continue;
          switch(method){
            case 'getByRole':if(role(el)!==q||(!o.includeHidden&&(!visible(el)||el.closest('[hidden],[aria-hidden=true]')))||(o.name!==undefined&&!matches(name(el),o.name,o.exact))||(o.level!==undefined&&Number(el.getAttribute('aria-level')||el.localName.slice(1))!==o.level))continue;break;
            case 'getByText':if(el.matches('script,style,head,head *')||!test(el.textContent)||Array.from(el.children).some(c=>test(c.textContent)))continue;break;
            case 'getByLabel':if(!label(el)||!test(label(el)))continue;break;
            case 'getByPlaceholder':if(!test(el.getAttribute('placeholder')))continue;break;
            case 'getByTitle':if(!test(el.getAttribute('title')))continue;break;
            case 'getByAltText':if(!test(el.getAttribute('alt')))continue;break;
            case 'getByTestId':if(el.getAttribute('data-testid')!==q)continue;break;
          }
          found.add(el);
        }
      }
      list=[...found];
    }
    return list;
  };
  const describe=(el,method)=>{
    const form=method==='formSchema', selector=form?'input:not([type=hidden]),textarea,select,[contenteditable=true]':'*';
    const nodes=[el.matches(selector)?el:null,...Array.from(el.querySelectorAll(selector)).slice(0,5000)].filter(Boolean);
    if(form)return nodes.slice(0,100).map(e=>({name:e.name||e.id||'',label:(label(e)||e.placeholder||'').slice(0,180),type:e.type||e.localName,required:!!e.required,disabled:disabled(e),manual:e.matches(sensitive)}));
    return nodes.filter(e=>role(e)&&visible(e)).slice(0,150).map(e=>'- '+role(e)+' '+JSON.stringify(name(e).slice(0,180))).join('\n');
  };
  const html=(el,outer=false)=>{
    if(!el.matches(sensitive)&&!el.querySelector(sensitive))return outer?el.outerHTML:el.innerHTML;
    const copy=el.cloneNode(true);
    for(const field of [copy,...copy.querySelectorAll(sensitive)])if(field.matches(sensitive))field.removeAttribute('value');
    return outer?copy.outerHTML:copy.innerHTML;
  };
  const focus=el=>{guard(el);el.focus({preventScroll:true});guard(el);if(document.activeElement!==el)throw Error('Not focused')};
  const change=el=>{for(const type of ['input','change'])el.dispatchEvent(new Event(type,{bubbles:true}))};
  // Every part is synchronous. Only the host can schedule the next part.
  const write=(el,s,append=false,part)=>{
    str(s,10000);focus(el);if(!editable(el))throw Error('Not editable');
    // Focus only: cancellation during cursor travel must preserve the old value and selection.
    if(part?.index===0){
      typing={el,id:part.id,index:1,append,typeKeys:part.typeKeys,value:el.isContentEditable?el.textContent:el.value};
      return;
    }
    if(el.isContentEditable)el.textContent=(append?el.textContent:'')+s;
    else if(append&&el.selectionStart!=null)el.setRangeText(s,el.selectionStart,el.selectionEnd,'end');
    else el.value=(append?el.value:'')+s;
    typing=part&&!part.last?{el,id:part.id,index:part.index+1,append:true,typeKeys:part.typeKeys,value:el.isContentEditable?el.textContent:el.value}:null;
    el.dispatchEvent(new Event('input',{bubbles:true}));
    if(!part||part.last)el.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const keyboard=(el,method,s,part)=>{
    guard(el);
    moveHud(el,null,null,'key');
    if(method==='insertText'||method==='type')return write(el,s,true,part);
    if(method!=='press')throw Error('Unsupported keyboard operation');
    const key=str(s,40);
    if(!key)throw Error('Missing key');
    const emit=type=>el.dispatchEvent(new KeyboardEvent(type,{key,bubbles:true,cancelable:true}));
    if(emit('keydown')&&document.activeElement===el){
      guard(el);
      if(key.length===1&&editable(el))write(el,key,true,part);
      else if(key==='Enter'&&(el.matches('textarea')||el.isContentEditable))write(el,'\n',true,part);
      else if(key==='Enter'&&el.matches('button,a[href]'))el.click();
      else if(key==='Enter'&&el.form)el.form.requestSubmit();
      else if(key==='Backspace'&&editable(el)&&el.selectionStart!=null){
        el.setRangeText('',Math.max(0,el.selectionStart-(el.selectionStart===el.selectionEnd?1:0)),el.selectionEnd,'end');change(el);
      }
    }
    emit('keyup');
  };
  let mx=innerWidth/2,my=innerHeight/2,pressed=false;
  function wheelTarget(x,y){
    const horizontal=Math.abs(x)>Math.abs(y),delta=horizontal?x:y;
    for(let el=document.elementFromPoint(mx,my);el&&el!==document.scrollingElement;el=el.parentElement){
      const style=getComputedStyle(el);
      if(!['auto','scroll','overlay'].includes(horizontal?style.overflowX:style.overflowY))continue;
      const pos=horizontal?el.scrollLeft:el.scrollTop;
      const max=horizontal?el.scrollWidth-el.clientWidth:el.scrollHeight-el.clientHeight;
      const rtl=horizontal&&style.direction==='rtl';
      if(max>0&&(delta<0?pos>(rtl?-max:0):pos<(rtl?0:max)))return el;
      if((horizontal?style.overscrollBehaviorX:style.overscrollBehaviorY)!=='auto')return el;
    }
    return window;
  }
  const mouse=(method,[x,y])=>{
    if(method==='wheel'){
      if(![x,y].every(n=>Number.isFinite(n)&&Math.abs(n)<=10000))throw Error('Invalid wheel delta');
      scrollHud(x,y);wheelTarget(x,y).scrollBy({left:x,top:y,behavior:reduced?'instant':'smooth'});return;
    }
    if(method==='move'||method==='click'){
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=innerWidth||y>=innerHeight)throw Error('Outside viewport');
      mx=x;my=y;
    }else if(method!=='down'&&method!=='up')throw Error('Unsupported mouse operation');
    const target=document.elementFromPoint(mx,my);guard(target);moveHud(target,mx,my,method);
    if(method==='down'||method==='up')pressed=method==='down';
    target.dispatchEvent(new MouseEvent(method==='click'?'click':'mouse'+method,{bubbles:true,cancelable:true,clientX:mx,clientY:my,buttons:pressed?1:0}));
  };
  const operate=(action,{method,args,chain,nativeEnter,part})=>{
    const [q]=args;
    if(action==='keyboard'&&nativeEnter){guard(document.activeElement);moveHud(document.activeElement,null,null,'key');return true;}
    if(action==='keyboard')return keyboard(document.activeElement,method,q,part);
    if(action==='mouse')return mouse(method,args);
    if(action==='page'){
      switch(method){
        case 'waitForLoadState': {
          const state=q??'load';
          if(state!=='domcontentloaded'&&state!=='load')throw Error('Unsupported load state');
          return document.readyState==='complete'||(state==='domcontentloaded'&&document.readyState==='interactive')?null:{retry:true};
        }
        case 'waitForURL': {
          if(typeof q!=='string'||!q)throw Error('Expected URL string');
          const pattern=q.split('**').map(part=>part.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&')).join('.*');
          return new RegExp('^'+pattern+'$').test(location.href)?null:{retry:true};
        }
        case 'content':return html(document.documentElement,true);
        case 'viewportSize':return {width:innerWidth,height:innerHeight};
        case 'title':return document.title;
        case 'url':return location.href;
        case 'formSchema':case 'ariaSnapshot':return describe(document.documentElement,method);
        default:throw Error('Unsupported page operation');
      }
    }
    const list=query(chain),el=list[0],retry={retry:true};
    if(method==='count')return list.length;
    if(method==='allInnerTexts'||method==='allTextContents'){
      if(list.length>500)throw Error('Too many matches');
      return list.map(e=>(method==='allInnerTexts'?e.innerText:e.textContent)?.slice(0,16384)??'');
    }
    if(list.length>1)throw Error('Strict mode violation: '+list.length+' matches');
    if(method==='isVisible')return !!el&&visible(el);
    if(method==='waitFor'){
      const state=q?.state??'visible';
      if(!['attached','detached','visible','hidden'].includes(state))throw Error('Invalid wait state');
      const ready=state==='attached'?!!el:state==='detached'?!el:state==='visible'?el&&visible(el):!el||!visible(el);
      return ready?null:retry;
    }
    if(!el)return retry;
    switch(method){
      case 'textContent':return el.textContent;
      case 'innerText':return el.innerText;
      case 'innerHTML':return html(el);
      case 'getAttribute':if(str(q).toLowerCase()==='value'&&el.matches(sensitive))throw Error('Manual input required');return el.getAttribute(q);
      case 'inputValue':if(el.matches(sensitive)||!el.matches('input,textarea,select'))throw Error('Cannot read value');return el.value;
      case 'isChecked':return !!el.checked||el.getAttribute('aria-checked')==='true';
      case 'isDisabled':return disabled(el);
      case 'isEditable':return editable(el);
      case 'ariaSnapshot':case 'formSchema':return describe(el,method);
      case 'boundingBox':{
        if(!visible(el))return null;
        const {x,y,width,height}=el.getBoundingClientRect();return {x,y,width,height};
      }
    }
    if(!['click','dblclick','hover','fill','clear','press','check','uncheck','scrollIntoViewIfNeeded','selectOption'].includes(method))throw Error('Unsupported locator operation');
    guard(el);if(!visible(el))return retry;
    const before=method==='scrollIntoViewIfNeeded'?el.getBoundingClientRect():null;
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    if(before){const after=el.getBoundingClientRect();return scrollHud(before.left-after.left,before.top-after.top);}
    const r=el.getBoundingClientRect(),x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
    const hit=document.elementFromPoint(x,y);if(!el.contains(hit))return retry;guard(hit);
    if(method!=='hover'&&method!=='press')moveHud(el,x,y,['fill','clear'].includes(method)?'key':method==='dblclick'?'click':method);
    switch(method){
      case 'hover':return mouse('move',[x,y]);
      case 'click':el.click();return;
      case 'dblclick':el.click();guard(el);el.click();el.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));return;
      case 'press':focus(el);if(nativeEnter){moveHud(el,null,null,'key');return true;}return keyboard(el,'press',q);
      case 'fill':case 'clear':return write(el,method==='clear'?'':q,false,part);
      case 'check':case 'uncheck':{
        if(!el.matches('input:is([type=checkbox],[type=radio])'))throw Error('Expected checkable input');
        const checked=method==='check';if(el.checked!==checked)el.click();if(el.checked!==checked)throw Error('Check failed');return;
      }
      case 'selectOption':{
        const options=Array.isArray(q)?q:[q];
        if(!el.matches('select')||options.length>100||(!el.multiple&&options.length>1))throw Error('Invalid selection');
        const selected=options.map(v=>Array.from(el.options).find(o=>typeof v==='string'?o.value===v||o.label===v:
          v&&((v.value!=null&&o.value===v.value)||(v.label!=null&&o.label===v.label)||o.index===v.index)));
        if(selected.some(o=>!o||disabled(o)))throw Error('Option unavailable');
        for(const o of el.options)o.selected=selected.includes(o);change(el);return selected.map(o=>o.value);
      }
    }
  };
  window.__dshPage = (action,a={}) => {
    if(action==='activity')return activity(a.intention,a.thinking);
    if(action==='inspect'){
      clear();inspect=!!a.enabled;zh=a.zh;
      Object.assign(panel.style,{backgroundColor:a.background,borderColor:a.border,color:a.text});
      return true;
    }
    if(inspect)throw Error('Element picker active');
    if(action==='inputPart'){
      const current=typing;typing=null;
      const el=current?.el;
      if(!el?.isConnected||document.activeElement!==el||current.id!==a.id||current.index!==a.index||
         (el.isContentEditable?el.textContent:el.value)!==current.value)throw Error('Input interrupted');
      if(current.typeKeys&&/^[\x20-\x7e\n]$/.test(a.text)){
        keyboard(el,'press',a.text==='\n'?'Enter':a.text,{...a,typeKeys:true});
        if(!a.last&&!typing&&document.activeElement===el)typing={...current,index:a.index+1};
      }else write(el,a.text,current.append,{...a,typeKeys:current.typeKeys});
      return null;
    }
    typing=null;
    if(['locator','mouse','keyboard','page'].includes(action)){
      const result=operate(action,a)??null;
      if(JSON.stringify(result).length>65536)throw Error('Browser result too large');
      return result;
    }
    if(action==='snapshot'){
      refs.clear();const elements=[];
      for(const el of document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link],[contenteditable=true],img[alt]')){
        const r=el.getBoundingClientRect(); if(!r.width||!r.height||r.bottom<0||r.top>innerHeight||r.right<0||r.left>innerWidth||getComputedStyle(el).visibility!=='visible')continue;
        const ref=ids.get(el) || documentId+'-e'+(++sequence);ids.set(el,ref);refs.set(ref,el);elements.push({ref,role:role(el),label:text(el).slice(0,180),disabled:!!el.disabled});if(elements.length>=100)break;
      }
      return {elements,text:(document.body?.innerText||'').slice(0,6000)};
    }
    if(action==='scroll'){mouse('wheel',[a.x||0,a.y||0]);return true}
    if(action==='press'){
      const el=document.activeElement; if(el.matches('input[type=password],input[type=file]'))throw Error('Manual input required');
      moveHud(el,null,null,'key');
      if(!a.native)for(const type of ['keydown','keyup'])el.dispatchEvent(new KeyboardEvent(type,{key:a.key,bubbles:true}));return true;
    }
    const el=refs.get(a.ref);if(!el?.isConnected)throw Error('Stale ref; take a new snapshot');
    if(action==='comment')return text(el);
    if(action==='highlight'){clear();draw(el);timer=setTimeout(clear,1800);return true}
    if(el.matches('input[type=password],input[type=file],input[autocomplete=one-time-code],:disabled'))throw Error('Manual input required');
    const r=el.getBoundingClientRect(),x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
    if(!el.contains(document.elementFromPoint(x,y)))throw Error('Target not visible');
    if(action==='click'||action==='type')moveHud(el,x,y,action==='type'?'key':'click');
    if(action==='click'){if(!a.native)el.click();return {x,y}}
    if(action==='type'){
      if(a.part){write(el,a.text,false,a.part);return true;}
      if(!el.matches('input,textarea,[contenteditable=true]'))throw Error('Not editable');
      el.focus();if(document.activeElement!==el)throw Error('Not focused');
      if(!a.native){if(el.isContentEditable)el.textContent=a.text;else el.value=a.text;el.dispatchEvent(new Event('input',{bubbles:true}))}return true;
    }
    throw Error('Unsupported action');
  };
})();`;
