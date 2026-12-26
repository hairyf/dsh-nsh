import {mount,View,signal,Text} from 'nsh';
import {BrowserHud,browserCursor} from '../features/browser/browser-hud';

mount(()=>{
  const cursor=browserCursor(),running=signal(true);
  const idle=signal(false),mid=signal(false);
  cursor.target.set({x:.5,y:.5});
  return <View style={{width:480,height:320}}>
    <View role="button" testID="toggle-run" onPress={()=>running.set(!running())}><Text>Toggle</Text></View>
    <View role="button" testID="pause" onPress={()=>{idle.set(true);setTimeout(()=>mid.set(true),350);setTimeout(()=>idle.set(false),1200);}}><Text>{mid()?'Mid-gap':'Pause'}</Text></View>
    <BrowserHud idle={idle()} cursor={cursor} text={running()?'检查搜索结果是否已经加载并确认输入的关键词是否正确显示在页面中':''}/>
  </View>;
});
