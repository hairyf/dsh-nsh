import { mount, setColorScheme, Text, View } from 'nsh';
import { Backend } from 'dsh-native';
import { createDshStore } from '../../shared/app-store';
import { Shell } from '../shell/shell';
import { switchLook } from '../../components/gallery-ui/look/switch';

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = false;
  snapshot.sessions = [{ id:'demo', title:'Example', preset:'standard', permission:'workspace-write', backend:'dsh', state:'idle', updatedAt:10, createdAt:10, messageCount:1, preview:'' }];
  let transcript: unknown;
  const store = createDshStore({bootstrapJson:()=>JSON.stringify(snapshot),dispatch:action=>JSON.stringify({ok:true,value:action==='sessions/get' ? transcript : null}),startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0});
  transcript = {...store.transcript(), sessionId:'demo', title:'Example'};
  const on = switchLook(()=>true), off = switchLook(()=>false);
  return <View style={{flex:1}}>
    <View style={{flexDirection:'row',gap:20}}>
      <View testID="connect" onPress={()=>{store.starting.set(true);store.runtime.update(r=>({...r,connected:true}));}}><Text>Connect</Text></View>
      <View testID="ready" onPress={()=>store.starting.set(false)}><Text>Ready</Text></View>
      <View testID="dark" onPress={()=>setColorScheme('dark')}><Text>Dark</Text></View>
      <View testID="light" onPress={()=>setColorScheme('light')}><Text>Light</Text></View>
      <Text>{`${on.thumbStyle.backgroundColor}/${off.thumbStyle.backgroundColor}`}</Text>
      <Text>{`${on.thumbStyle.backgroundImage}/${off.thumbStyle.backgroundImage}`}</Text>
      <Text>{store.activeSessionId() || 'no-selection'}</Text>
    </View>
    <Shell store={store}/>
  </View>;
});
