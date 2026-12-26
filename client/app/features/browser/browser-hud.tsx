import {cleanup,computed,reduceMotion,signal,Text,View} from 'nsh';
import {animationEffect} from './animation-effect';
import {Pointer,PressWave,type PointerMode} from './browser-pointer';

import {darkRegion,finishFrame,glide,type Point} from './browser-motion';
const home={x:.34,y:.11};
function Shine(p:{text:string;dark:boolean}){
  const phase=signal(0),start=Date.now()+160;
  const timer=setInterval(()=>phase.set(Math.max(0,Date.now()-start)%1800/1800),32);
  cleanup(()=>clearInterval(timer));
  // Slide clipped copies of the same shaped run so glyph widths never change.
  const width=signal(0);
  return <View testID="browser-shine" onLayout={e=>width.set(e.bounds.size.width)} style={{position:'absolute',left:9,right:9,top:0,bottom:0,overflow:'hidden'}}>
    <Each of={[-2,-1,0,1,2]}>{i=>{
      const x=()=>width()*(phase()*3-1+i()*.1);
      return <View style={{position:'absolute',left:x(),width:width()*.1,top:0,bottom:0,overflow:'hidden',opacity:1-Math.abs(i())*.33}}>
        <View style={{position:'absolute',left:-x(),width:width(),top:0,bottom:0,justifyContent:'center'}}>
          <Text style={{fontSize:12,fontWeight:'500',color:p.dark?'#0B0C0F':'white',numberOfLines:1}}>{p.text}</Text>
        </View>
      </View>;
    }}</Each>
  </View>;
}
export function browserCursor(){
  const dark=signal(false),target=signal(home),size=signal({width:0,height:0});
  const label=signal(''),mode=signal<PointerMode>('dots'),keyboard=computed(()=>mode()==='key');
  const waves=signal<Point[]>([]),pressed=signal(false);
  let grid:Uint8Array|undefined;
  function sample(data:unknown){
    grid=Array.isArray(data)&&data.length===3072&&data.every(v=>Number.isInteger(v)&&v>=0&&v<=255)?Uint8Array.from(data):undefined;
    if(grid)dark.set(darkRegion(grid,target()));
  }
  let caption='',frame:ReturnType<typeof setInterval>|undefined;
  let end:ReturnType<typeof setTimeout>|undefined,release:typeof end;
  function cancel(){clearInterval(frame);clearTimeout(end);clearTimeout(release);}
  cleanup(cancel);
  function describe(text:string){
    if(text===caption)return;
    caption=text;label.set(text);
    if(!text)mode.set('dots');
    if(!text){cancel();grid=undefined;dark.set(false);target.set(home);waves.set([]);pressed.set(false);}
  }
  function move(item:Point&{mode?:unknown;dark?:unknown}){
    if(!caption||!Number.isFinite(item.x)||!Number.isFinite(item.y))return;
    clearInterval(frame);
    const point={x:Math.min(1,Math.max(0,item.x)),y:Math.min(1,Math.max(0,item.y))};
    const icon=item.mode,from=target(),dx=point.x-from.x,dy=point.y-from.y;
    if(icon==='up'||icon==='down'||icon==='left'||icon==='right')grid=undefined;
    const distance=Math.hypot(dx*size().width,dy*size().height);
    const duration=reduceMotion()||distance<1?0:Math.round(Math.min(220,Math.max(120,distance*.45)));
    const start=Date.now();
    const arrive=()=>{
      target.set(point);dark.set(grid?darkRegion(grid,point):item.dark===true);
      mode.set(icon==='key'||icon==='down'||icon==='up'||icon==='left'||icon==='right'?icon:'pointer');
      if(icon==='click'&&!reduceMotion()){
        clearTimeout(end);clearTimeout(release);pressed.set(true);waves.set([point]);
        release=setTimeout(()=>pressed.set(false),90);
        end=setTimeout(()=>waves.set([]),930);
      }
    };
    if(!duration)return arrive();
    frame=setInterval(()=>{
      const elapsed=Date.now()-start;
      if(elapsed>=duration){clearInterval(frame);arrive();return;}
      const t=glide(elapsed/duration);
      target.set({x:from.x+dx*t,y:from.y+dy*t});
    },16);
  }
  return {sample,dark,target,size,label,keyboard,mode,waves,pressed,move,describe};
}

export function BrowserHud(p:{cursor:ReturnType<typeof browserCursor>;text:string;skipExit?:boolean;idle?:boolean;reasoning?:boolean;thinkingLabel?:string}){
  const c=p.cursor,size=c.size;
  const clock=signal({phase:'off',seconds:0});
  // Clock belongs to a browser step or the gap between steps, not individual stream chunks.
  const phase=computed(()=>!p.text?'off':p.reasoning?'reasoning':p.idle?'idle':'step:'+p.text);
  animationEffect(phase,current=>{
    const start=Date.now();
    clock.set({phase:current,seconds:0});
    if(current==='off'||current==='idle')return;
    const timer=setInterval(()=>clock.set({phase:current,seconds:Math.floor((Date.now()-start)/1000)}),1000);
    return ()=>clearInterval(timer);
  });
  const exit=signal<ReturnType<typeof finishFrame>|null>(null);
  let active=false;
  animationEffect(()=>({text:p.text,skip:p.skipExit,reduced:reduceMotion()}),({text,skip,reduced})=>{
    if(text||skip||!active){
      active=!!text;exit.set(null);c.describe(text);return;
    }
    const start=Date.now();
    exit.set(finishFrame(0,reduced));
    const timer=setInterval(()=>{
      const frame=finishFrame(Date.now()-start,reduced);
      if(frame.opacity>0){exit.set(frame);return;}
      clearInterval(timer);active=false;exit.set(null);c.describe('');
    },16);
    return ()=>clearInterval(timer);
  });
  const displayed=signal(''),visible=signal(false);
  const caption=computed(()=>{
    const elapsed=clock().phase===phase()?clock().seconds:0;
    if(phase()==='off'||phase()==='idle')return '';
    if(phase()==='reasoning')return elapsed<4?'':`${p.thinkingLabel||'Thinking'}${elapsed>=10?` (${elapsed}s)`:''}…`;
    return elapsed>=8?`${c.label()} (${elapsed}s)`:c.label();
  });
  const mode=computed(()=>phase().startsWith('step:')||(visible()&&!caption())?c.mode():'dots' as const);
  let readableUntil=0,lastAction='';
  animationEffect(()=>({next:caption(),state:phase()}),({next,state})=>{
    if(state==='off'){readableUntil=0;lastAction='';visible.set(false);return;}
    if(next){
      if(state.startsWith('step:')&&lastAction!==state){
        lastAction=state;
        readableUntil=Date.now()+Math.min(4000,2000+Array.from(next).length*40);
      }
      displayed.set(next);visible.set(true);return;
    }
    lastAction='';
    // Keep short actions readable without delaying the next action or Stop.
    const hide=setTimeout(()=>visible.set(false),Math.max(450,readableUntil-Date.now()));
    return ()=>clearTimeout(hide);
  });
  const px=(pt:Point)=>Math.max(10,Math.min(size().width-12,size().width*pt.x));
  const py=(pt:Point)=>Math.max(12,Math.min(size().height-12,size().height*pt.y));
  const x=computed(()=>px(c.target())+(mode()==='pointer'?5.7:0));
  const y=computed(()=>py(c.target())+(mode()==='pointer'?7.4:0));
  const left=()=>x()>size().width/2&&x()>size().width-300;
  const room=computed(()=>Math.max(0,Math.min(280,(left()?x():size().width-x())-22)));
  return <View style={{position:'absolute',left:0,right:0,top:0,bottom:0,pointerEvents:'none',overflow:'hidden'}} onLayout={e=>size.set(e.bounds.size)}>
    <If when={!!p.text||!!exit()}>
      <Each of={c.waves()}>{w=><PressWave dark={c.dark()} x={px(w())} y={py(w())}/>}</Each>
      <View testID="browser-hud" style={{position:'absolute',left:0,top:0,width:20,height:24,transform:[{translateX:x()-10},{translateY:y()-12}]}}>
        <View testID={exit()?'browser-finishing':'browser-operating'} style={{width:20,height:24,opacity:exit()?.opacity??1,transform:[{rotate:`${exit()?.angle??0}deg`},{scale:exit()?.scale??1}]}}>
          <Pointer dark={c.dark()} mode={exit()?'pointer':mode()} pressed={c.pressed()}/>
        </View>
          <View style={{opacity:visible()&&!exit()?1:0,transitionProperty:'opacity',transitionDuration:reduceMotion()?0:visible()?140:120,position:'absolute',top:1,left:left()?-5-room():23,width:room(),height:22,alignItems:left()?'flex-end':'flex-start'}}>
            <View testID={visible()?'browser-caption':'browser-caption-hidden'} style={{maxWidth:'100%',height:22,justifyContent:'center',paddingHorizontal:9,borderRadius:11,borderWidth:1,borderColor:c.dark()?'#0000001a':'#ffffff14',backgroundColor:c.dark()?'#F4F4F6':'#1F2023',boxShadow:'0 6px 16px -4px #0004'}}>
              <Text style={{fontSize:12,fontWeight:'500',color:c.dark()?'#5F6368':'#A8ABB1',numberOfLines:1}}>{displayed()}</Text>
              <If when={!!caption()&&phase()==='reasoning'&&!reduceMotion()}><Shine text={displayed()} dark={c.dark()}/></If>
            </View>
          </View>
      </View>
    </If>
  </View>;
}
