import { cleanup, computed, reduceMotion, signal, View } from 'nsh';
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
    <Each of={order}>{index=><View style={{position:'absolute',width:geometry().dot,height:geometry().dot,borderRadius:geometry().dot/2,
      left:index()===1||index()===2?geometry().width-geometry().dot:0,top:index()>=2?geometry().width-geometry().dot:0,
      backgroundColor:p.tint ?? colors.text,opacity:levels[(phase()-index()+4)%4],
      transitionProperty:'opacity',transitionDuration:step,transitionTimingFunction:'linear'}}/>}</Each>
  </View>;
}
