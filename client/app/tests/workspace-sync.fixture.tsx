import { cleanup, mount, Text, View } from 'nsh';
import { Backend } from 'dsh-native';
import { createDshStore } from '../../shared/app-store';

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.sessions = [];
  snapshot.workspaces = [{id:'legacy',name:'Local',path:'/old',order:0}];
  let host = 'alpha';
  const store = createDshStore({
    bootstrapJson:()=>JSON.stringify(snapshot),
    runtimeSnapshot:()=>JSON.stringify({status:snapshot.runtime,busy:false}),
    dispatch(action) {
      const value = action === 'workspaces/list' ? (host ? [{id:host,name:host,path:'/'+host,order:0}] : []) : null;
      return JSON.stringify({ok:true,value});
    },
    startRuntime:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0,
  });
  cleanup(store.startRuntime(false));
  return <View>
    <Text>{store.workspaces().map(w=>w.id).join(',') || 'empty'}</Text>
    <Text>{store.transcript().cwd}</Text>
    <View testID="change" onPress={()=>{host='beta';}}><Text>Change</Text></View>
    <View testID="clear" onPress={()=>{host='';}}><Text>Clear</Text></View>
    <View testID="draft" onPress={()=>store.newDraft()}><Text>Draft</Text></View>
  </View>;
});
