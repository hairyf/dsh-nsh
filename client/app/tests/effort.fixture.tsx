import {mount,View} from 'nsh';
import {Backend} from 'dsh-native';
import {createDshStore} from '../../shared/app-store';
import {Composer} from '../features/chat/composer';
import {Palette} from '../ui/palette';
mount(()=>{
  const snapshot=JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings,{lang:'zh-CN',defaultModel:'p/m',defaultEffort:'medium'});
  snapshot.models=[{provider:'p',id:'m',label:'GPT-6.3 Astra · routing group',efforts:['low','medium','high']}];
  snapshot.sessions=[];
  const store=createDshStore({bootstrapJson:()=>JSON.stringify(snapshot),dispatch:()=>JSON.stringify({ok:true,value:null}),startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0});
  return <View style={{flex:1,justifyContent:"center"}}><Composer store={store} welcome compact={false} onOpenPage={()=>{}}/><If when={!!store.overlay()}><Palette store={store} close={()=>store.overlay.set(null)}/></If></View>;
});
