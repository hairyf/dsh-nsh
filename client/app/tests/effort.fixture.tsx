import {mount,View} from 'nsh';
import {Backend} from 'dsh-native';
import {createDshStore} from '../../shared/app-store';
import {ComposerDock} from '../features/chat/composer-dock';
import {Palette} from '../ui/palette';
mount(()=>{
  const snapshot=JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings,{activeBackend:'dsh',lang:'zh-CN',defaultModel:'p/m',defaultEffort:'medium'});
  snapshot.models=[{provider:'p',id:'m',label:'GPT-6.3 Astra · routing group',efforts:['low','medium','high']}];
  snapshot.sessions=[];
  const store=createDshStore({bootstrapJson:()=>JSON.stringify(snapshot),dispatch:()=>JSON.stringify({ok:true,value:null}),startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0});
  return <View style={{flex:1}}><ComposerDock store={store} onOpenPage={()=>{}}/><If when={!!store.overlay()}><Palette store={store} close={()=>store.overlay.set(null)}/></If></View>;
});
