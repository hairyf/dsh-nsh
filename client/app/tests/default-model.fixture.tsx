import { mount, signal, Text, View } from "nsh";
import { compactWindow } from "../utils/geometry";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { PersonalSettingsPage } from "../pages/directory";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings, { lang: "zh-CN", defaultModel: "a/first", defaultEffort: "high" });
  snapshot.runtime.connected = false;
  snapshot.sessions = [];
  snapshot.models = [{ provider:"a", id:"first", label:"First", efforts:["high"] },
    { provider:"deepseek-official", id:"group/flash", label:"DeepSeek Flash", efforts:["low"] }];
  const result = signal("");
  const store = createDshStore({bootstrapJson:()=>JSON.stringify(snapshot), dispatch:(action,args)=>{
    if(action === "settings/update") {
      const patch = JSON.parse(args);
      result.set(`${patch.defaultModel}:${patch.defaultEffort}`);
      return JSON.stringify({ok:true,value:{...snapshot.settings,...patch}});
    }
    if(action === "sessions/selectModel") result.set("session changed");
    return JSON.stringify({ok:true,value:null});
  },startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0});
  store.activeSessionId.set("existing");
  store.transcript.update(t=>({...t,model:"first"}));
  return <View style={{flex:1}}><PersonalSettingsPage compact={compactWindow()} store={store} navigate={()=>{}}/>
    <Text>{result()}|{store.currentModel()?.id}</Text></View>;
});
