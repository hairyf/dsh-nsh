import {cleanup,Image,reduceMotion,signal,View} from 'nsh';
import {animationEffect} from './animation-effect';
import {curve,glide,tapEase} from './browser-motion';

export type PointerMode='pointer'|'up'|'down'|'left'|'right'|'key'|'dots';
// Webview agent SVG geometry, in the original 64-unit viewBox (hotspot 5.3,3.6).
const svg=(content:string)=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="-20 -20 64 64" fill="#111317" stroke="white" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${content}</svg>`);
const arrow=svg('<path d="M5.34 4.77 Q5 3 6.4 4.13 L17.8 13.27 Q19.2 14.4 17.41 14.56 L13.6 14.89 Q12.4 15 11.72 15.99 L9.42 19.32 Q8.4 20.8 8.06 19.03 Z"/>');
const body=svg('<rect x="6.5" y="2" width="9" height="14" rx="4.5"/>');
const wheel=svg('<rect x="10.25" y="4.5" width="1.5" height="3" rx=".75" fill="white" stroke="none"/>');
const chev=svg('<g fill="none"><path d="M8 19.5 L11 22 L14 19.5" stroke-width="4"/><path d="M8 19.5 L11 22 L14 19.5" stroke="#111317" stroke-width="2"/></g>');
const keyboard=svg('<rect x="1.5" y="4" width="19" height="14" rx="3.2"/>');
const keys=[[3.6,6.2,3.1,0],[7.5,6.2,3.1,450],[11.4,6.2,3.1,180],[15.3,6.2,3.1,630],[4.8,9.4,3.2,270],[9.4,9.4,3.2,90],[14,9.4,3.2,540],[6.2,12.6,9.6,360]];
const dots=[[6.5,6.5],[15.5,6.5],[15.5,15.5],[6.5,15.5]].map(([x,y])=>svg(`<circle cx="${x}" cy="${y}" r="3" fill="#3A3A40" stroke-width="1"/>`));
const layer={position:'absolute' as const,width:64,height:64,left:0,top:0};
const rotation={up:'180deg',down:'0deg',left:'90deg',right:'-90deg',pointer:'0deg',dots:'0deg',key:'0deg'} as const;
function clock(){
  const t=signal(0),start=Date.now();
  if(!reduceMotion()){
    const timer=setInterval(()=>t.set(Date.now()-start),32);
    cleanup(()=>clearInterval(timer));
  }
  return t;
}
const alternate=new Map<string,string>();
function themed(src:string,dark:boolean){
  if(!dark)return src;
  if(!alternate.has(src))alternate.set(src,src.replaceAll('white','%230B0C0F').replaceAll('%23111317','%23FFFFFF').replaceAll('%233A3A40','%23D6D6DA'));
  return alternate.get(src)!;
}
function Keyboard(p:{dark:boolean}){
  const time=clock();
  const tap=(delay:number)=>{
    const t=Math.max(0,time()-delay)%720/720;
    return t<.18?tapEase(t/.18):1-tapEase((t-.18)/.24);
  };
  return <View testID="browser-keyboard" style={layer}>
    <Image src={themed(keyboard,p.dark)} style={layer}/>
    <Each of={keys}>{k=><View style={{position:'absolute',left:20+k()[0],top:20+k()[1],width:k()[2],height:2.2,borderRadius:k()[2]>4?.7:.6,
      backgroundColor:tap(k()[3])>.45?(p.dark?'#8AB4F8':'#3367F6'):(p.dark?'#0B0C0F':'white'),opacity:.9+.1*tap(k()[3]),transform:[{translateY:.85*tap(k()[3])},{scale:1-.12*tap(k()[3])}]}}/>}</Each>
  </View>;
}
function Scroll(p:{dark:boolean}){
  const time=clock(), phase=()=>reduceMotion()?.4:Math.max(0,time()-192)%700/700;
  const travel=()=>tapEase(phase());
  return <View style={layer}>
    <Image src={themed(body,p.dark)} style={layer}/>
    <Image src={themed(wheel,p.dark)} style={{...layer,opacity:Math.min(1,phase()*4,(1-phase())*4),transform:[{translateY:-1.5+travel()*4.5}]}}/>
    <Image src={themed(chev,p.dark)} style={{...layer,opacity:Math.min(phase()/.4,(1-phase())/.6),transform:[{translateY:-2+travel()*4.5}]}}/>
  </View>;
}
function Grid(p:{dark:boolean}){
  const time=clock();
  const opacity=(i:number)=>{const t=Math.max(0,time()-350*i)%1400/1400;return reduceMotion()?.7:.2+.8*curve(Math.min(t/.3,(1-t)/.7),.42,0,.58,1);};
  return <View testID="browser-dots" style={layer}><Each of={dots}>{(src,i)=><Image src={themed(src(),p.dark)} style={{...layer,opacity:opacity(i())}}/>}</Each></View>;
}
function Glyph(p:{mode:PointerMode;pressed:boolean;dark:boolean}){
  return <View style={{...layer,transform:[{rotate:rotation[p.mode]}]}}>
    <If when={p.mode==='pointer'} else={<If when={p.mode==='key'} else={<If when={p.mode==='dots'} else={<Scroll dark={p.dark}/>}><Grid dark={p.dark}/></If>}><Keyboard dark={p.dark}/></If>}>
      <Image src={themed(arrow,p.dark)} style={{...layer,transform:[{scale:p.pressed?.86:1}],transitionDuration:90,transitionProperty:'transform'}}/>
    </If>
  </View>;
}
export function Pointer(p:{mode:PointerMode;pressed:boolean;dark:boolean}){
  let previous:PointerMode|undefined;
  const outgoing=signal<PointerMode|null>(null),progress=signal(1);
  animationEffect(()=>({next:p.mode,reduced:reduceMotion()}),({next,reduced})=>{
    const old=previous;
    previous=next;
    if(!old||old===next||reduced){outgoing.set(null);progress.set(1);return;}
    const start=Date.now(),duration=old==='dots'||next==='dots'?650:320;
    outgoing.set(old);progress.set(0);
    const timer=setInterval(()=>{
      const t=(Date.now()-start)/duration;
      progress.set(t);
      if(t>=1){clearInterval(timer);outgoing.set(null);}
    },16);
    return ()=>clearInterval(timer);
  });
  return <View testID={p.mode==='dots'||p.mode==='key'?'browser-glyph':'browser-'+p.mode} style={{...layer,left:-21,top:-19}}>
    <If when={!!outgoing()}><View style={{...layer,opacity:1-glide(progress()/.6),transform:[{scale:1-.6*glide(progress())}]}}>
      <Glyph mode={outgoing()??'pointer'} pressed={false} dark={p.dark}/>
    </View></If>
    <View style={{...layer,opacity:glide(progress()/.7),transform:[{scale:.4+.6*glide(progress())}]}}>
      <Glyph mode={p.mode} pressed={p.pressed} dark={p.dark}/>
    </View>
  </View>;
}
const bursts=[[0,520,.5,1.9,.35,0],[0,700,.3,2.4,1,2],[110,820,.3,3.1,.75,1.5]];
export function PressWave(p:{x:number;y:number;dark:boolean}){
  const time=clock();
  const fraction=(delay:number,duration:number)=>Math.max(0,Math.min(1,(time()-delay)/duration));
  return <View testID="browser-wave" style={{position:'absolute',left:p.x-16,top:p.y-16,width:32,height:32}}>
    <Each of={bursts}>{item=>{
      const [delay,duration,from,to,alpha,border]=item();
      const remaining=()=>1-(border?curve(fraction(delay,duration),.2,.7,.3,1):curve(fraction(delay,duration),0,0,.58,1));
      return <View style={{position:'absolute',width:32,height:32,borderRadius:16,borderWidth:border,borderColor:p.dark?'#8AB4F8':'#3367F6',backgroundColor:border?'transparent':p.dark?'#8AB4F8':'#3367F6',
        opacity:time()<delay?0:alpha*remaining(),transform:[{scale:to-(to-from)*remaining()}]}}/>;
    }}</Each>
  </View>;
}
