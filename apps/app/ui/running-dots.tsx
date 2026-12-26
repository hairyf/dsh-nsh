import { Canvas, cleanup, computed, reduceMotion, signal, View } from 'nsh';
import { colors } from '../../../components/gallery-ui';
import { dotGeometry, dotMotion } from './dot-motion';

export function RunningDots(p:{testID?:string; size?:Parameters<typeof dotGeometry>[0]; tint?:string}) {
  const {levels,step,order}=dotMotion;
  const geometry=computed(()=>dotGeometry(p.size));
  const phase=signal(0);
  if (!reduceMotion()) {
    const timer=setInterval(()=>phase.update(i=>(i+1)%4),step);
    cleanup(()=>clearInterval(timer));
  }
  return <View testID={p.testID ?? 'session-running'} style={{width:geometry().width,height:geometry().width,flexShrink:0}}>
    <Each of={order}>{index=><Canvas draw={cx=>{
      const {width,dot}=geometry(), r=dot/2;
      cx.fillStyle=p.tint ?? colors.text;
      cx.beginPath();
      cx.arc(index()===1||index()===2?width-r:r,index()>=2?width-r:r,r,0,Math.PI*2);
      cx.fill();
    }} style={{position:'absolute',left:0,top:0,width:geometry().width,height:geometry().width,
      opacity:levels[(phase()-index()+4)%4],
      transitionProperty:'opacity',transitionDuration:step,transitionTimingFunction:'linear'}}/>}</Each>
  </View>;
}
