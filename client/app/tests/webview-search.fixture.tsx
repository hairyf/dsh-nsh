import {mount,signal,Text,WebView,type WebViewRef,View} from 'nsh';
import {browserPage} from '../features/browser/browser-page';
import {RunningDots} from '../ui/running-dots';

import {BrowserHud,browserCursor} from '../features/browser/browser-hud';
// Local, network-free WebView2 fixture. An untrusted Enter must not pass.
const html=`<!doctype html><meta charset="utf-8"><input style="display:none"><textarea></textarea><button style="position:absolute;left:240px;top:180px">Next</button><output></output>
<script>window.submits=0;window.inputs=0;document.addEventListener('input',()=>window.inputs++);document.addEventListener('keydown',event=>{
  if(event.key==='Enter'){
    event.preventDefault();window.submits++;document.querySelector('output').textContent=event.isTrusted+':'+event.target.value;
  }
})</script>`;
mount(()=>{
  let page!:WebViewRef;
  const cursor=browserCursor(), caption=signal('按回车提交搜索');
  let started=false, replacing=false;
  const documentHtml=signal(html);
  const status=signal('loading');
  const run=async()=>{
    if(replacing){
      replacing=false;
      if(cursor.label()!=='按回车提交搜索'||!cursor.keyboard())return status.set('Lost HUD on reload');
      caption.set('点击下一项');
      await page.evaluate(`window.__dshPage('activity',{intention:'点击下一项'});window.__dshPage('locator',{method:'click',chain:[{method:'getByRole',args:['button']}],args:[]})`,{timeout:3000});
      if(!cursor.label())return status.set('Missing caption during travel');
      setTimeout(()=>status.set(cursor.label()==='点击下一项'&&!cursor.keyboard()?'passed':'Wrong caption after arrival'),400);
      return;
    }
    if(started)return;
    started=true;
    try{
      await page.evaluate(`(()=>{
        const list=document.createElement('div');
        list.id='inner-scroll';
        list.style.cssText='position:absolute;top:100px;left:10px;width:150px;height:90px;overflow:auto;background:#121212';
        list.innerHTML='<div style="height:800px"></div>';
        document.body.append(list);document.body.style.height='2000px';
        const act=window.__dshPage;
        act('activity',{intention:'滚动列表'});
        act('mouse',{method:'move',args:[50,125]});
        act('mouse',{method:'wheel',args:[0,120]});
        return true;
      })()`,{timeout:3000});
      await new Promise(resolve=>setTimeout(resolve,600));
      const result=await page.evaluate(`(()=>{
        const list=document.querySelector('#inner-scroll');
        const ok=list.scrollTop>0&&window.scrollY===0;
        list.remove();document.body.style.height='';return ok;
      })()`,{timeout:3000});
      if(!result.value||!cursor.dark()||cursor.mode()!=='down'||cursor.target().x>.3)throw Error('Incorrect nested wheel or theme');
      const native=await WebView.inputAvailable();
      const read=async(script:string)=>(await page.evaluate(script,{timeout:3000})).value;
      if(!native)throw Error('WebView input unavailable');
      const queries=['为什么冬天的星星看起来更亮','猫为什么喜欢纸箱'];
      for(const [index,query] of queries.entries()){
        const result=await read(`(()=>{
          const act=window.__dshPage, text=${JSON.stringify(query)}, id='search-${index}';
          const height=innerHeight;
          act('activity',{intention:'定位搜索框'});
          const a=act('snapshot').elements[0],b=act('snapshot').elements[0];
          if(a.ref!==b.ref||a.role!=='textbox')throw Error('Unstable reference');
          const chain=[{method:'getByRole',args:['textbox']},{method:'first'}];
          const run=(method,args=[],options={})=>act('locator',{method,chain,args,...options});
          run('click');
          const before=window.inputs;
          act('activity',{intention:'输入搜索词'});
          run('fill',[''],{part:{id,index:0,last:false}});
          if(window.inputs!==before)throw Error('Spurious empty input');
          const chars=Array.from(text);
          chars.forEach((ch,i)=>{
            act('inputPart',{id,index:i+1,last:i===chars.length-1,text:ch});
            if(document.activeElement.value!==chars.slice(0,i+1).join(''))throw Error('Unexpected intermediate input');
          });
          if(run('inputValue')!==text||window.inputs-before!==chars.length)throw Error('Incomplete search');
          act('activity',{intention:'按回车提交搜索'});
          return run('press',['Enter'],{nativeEnter:true})===true&&height===innerHeight;
        })()`);
        if(result!==true)throw Error('Enter target not ready');
        page.sendInput({type:'key',key:'Enter'});
        await new Promise(resolve=>setTimeout(resolve,150));
        const text=await read(`(()=>{window.__dshPage('activity',{intention:'思考中…',thinking:true});return window.submits+':'+document.querySelector('output').textContent})()`);
        if(text!==`${index+1}:true:${query}`)throw Error('Wrong result: '+JSON.stringify(text));
      }
      const waitForMotion=()=>new Promise(resolve=>setTimeout(resolve,350));
      await waitForMotion();
      if(cursor.label()!=='按回车提交搜索'||!cursor.keyboard())throw Error('Lost last action');
      replacing=true;
      documentHtml.set(html.replace('Next','Next page'));
    }catch(e){status.set(String(e));}
  };
  return (
    <View style={{ flex: 1 }}>
      <Text>{status()}</Text>
      <RunningDots size="sm" />
      <RunningDots />
      <RunningDots size="lg" />
      <WebView
        ref={(node) => {
          page = node;
        }}
        html={documentHtml()}
        injectedJavaScriptBeforeContentLoaded={browserPage}
        injectedJavaScript={browserPage}
        onMessage={(e) => {
          const item = JSON.parse(e.data);
          if (item.kind === "dsh-target") cursor.move(item);
        }}
        style={{ flex: 1 }}
        onLoad={() => void run()}
        onError={(e) => status.set(JSON.stringify(e))}
      />
      <BrowserHud cursor={cursor} text={caption()} />
    </View>
  );
});
