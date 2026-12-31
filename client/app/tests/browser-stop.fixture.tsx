import { keymap, mount, Text, View } from "nsh";
import { Backend } from 'dsh-native';
import { createDshStore } from '../../shared/app-store';
import { Shell } from '../shell/shell';

mount(()=>{
  const snapshot=JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected=true;
  snapshot.settings.lang='zh-CN';
  snapshot.sessions=snapshot.terminals=snapshot.pairedComputers=[];
  snapshot.sessions=[{id:'root',title:'Browser stop',state:'idle',createdAt:10,updatedAt:20,archived:false,unread:false,pinned:false,backend:'dsh',cwd:'/project',messageCount:1}];
  let active=true, reasoning=false, rootStops=0;
  const ok=(value:unknown)=>JSON.stringify({ok:true,value});
  const store=createDshStore({
    bootstrapJson:()=>JSON.stringify(snapshot),
    dispatch(action,args):string {
      if(action==='bootstrap')return ok(snapshot);
      if(action==='sessions/list')return ok(snapshot.sessions);
      if (action === "sessions/get") return ok(store.transcript());
      if(action==='sessions/archive'){
        if(active||rootStops!==1||JSON.parse(args).sessionId!=='root')throw Error('Unexpected archive');
        snapshot.sessions[0].archived=true;
        return ok({sessionId:'root',flag:'archive',value:true});
      }
      if(action==='sessions/cancel'){
        if(JSON.parse(args).sessionId!=='root'||++rootStops!==1)throw Error('Wrong root cancellation');
        return ok({ok:true});
      }
      if(action==='dsh/http'){
        const {path,body}=JSON.parse(args);
        if(path==='/api/browser-agent/stop'){
          if(body.sessionId!=='root'||body.childId!=='child'||!active)throw Error('Wrong cancellation');
          active=false;
          return ok({accepted:true});
        }
        if(path==='/api/browser-agent/next'){
          return ok({task:null,activity:active?{id:'step',childId:'child',intention:'Read the search results',thinking:true,reasoning}:null});
        }
      }
      return ok(null);
    },
    startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',
    version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0,
  });
  store.activeSessionId.set('root');
  keymap.bind("mod+shift+1", () => store.activeSessionId.set("root"));
  keymap.bind("mod+shift+2", () => store.activeSessionId.set("other"));
  store.transcript.update(t=>({...t,sessionId:'root',title:'Browser stop'}));
  return <View style={{flex:1}}><View role="button" testID="toggle-reasoning" onPress={()=>{reasoning=!reasoning;}} style={{height:36}}><Text>Toggle reasoning event</Text></View><View style={{flex:1}}><Shell store={store}/></View></View>;
});
