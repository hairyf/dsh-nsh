import { sidechatMeta } from "../meta";
import { mount } from 'nsh';
import { Backend } from 'dsh-native';
import { createDshStore } from '../../../../client/shared/app-store';
import { Shell } from '../../../../client/app/shell/shell';

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  snapshot.models = [{ id: "m", provider: "p", label: "Test", efforts: ["medium", "high"] }];
  const plugins = [
    { entryId: sidechatMeta.id, moduleName: sidechatMeta.packageName, enabled: true },
  ];
  let effort = "medium";
  let pending = true;
  let sideStarted = 0;
  const side = () => ({
    ...store.transcript(),
    sessionId: "saved",
    title: "Saved side",
    subagents: [],
    running: !!sideStarted,
    turns: sideStarted
      ? [{ turn: 1, start: sideStarted, startSeq: 1, endSeq: null, endReason: null }]
      : [],
  });
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  const ok = (value: unknown): string => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args): string {
      const { parentSessionId, childSessionId, text, sessionId, threadId, question } =
        JSON.parse(args);
      if (action === "plugins/list") return ok(plugins);
      if (action === "plugins/bundles") return ok([]);
      if (action === "bootstrap") return ok(snapshot);
      if (action === "btw/status") return ok({ enabled: true, installed: true, canInstall: false });
      if (action === "btw/list")
        return ok({
          sessions: [
            {
              id: "saved",
              title: "Saved side",
              origin: "side",
              parentSessionId: "root",
              state: "idle",
              startSeq: null,
            },
          ],
        });
      if (action === "sessions/get" && sessionId === "saved") {
        if (pending) {
          pending = false;
          return JSON.stringify({ ok: false, error: "session/snapshot-pending" });
        }
        return ok(side());
      }
      if (action === "btw/ask") {
        if (sessionId !== "root" || threadId !== "saved" || question !== "resume")
          throw Error("Wrong side thread");
        sideStarted = Date.now();
        return ok({ threadId, startSeq: 1, transcript: side() });
      }
      if(action==='subagents/selectModel'){
        const pick=JSON.parse(args);
        if(parentSessionId!=='root'||childSessionId!=='first'||pick.reasoningEffort!=='high')throw Error('Wrong effort target');
        effort=pick.reasoningEffort;return ok({...pick,sessionId:childSessionId});
      }
      if(action==='sessions/requestId')return ok('req');
      if(action==='subagents/get'||action==='subagents/prompt'){
        if(parentSessionId!==(childSessionId==='second'?'first':'root'))throw Error('Wrong parent');
        if(action==='subagents/prompt'){
          if(childSessionId!=='first'||text!=='follow up')throw Error('Wrong child');
          store.transcript.update(t=>({...t,subagents:t.subagents.map(a=>({...a,status:'completed'}))}));
        }
        return ok({...store.transcript(),sessionId:childSessionId,effort:childSessionId==='first'?effort:'medium',subagents:[]});
      }
      return ok(null);
    },
    startRuntime:()=>'',runtimeSnapshot:()=>'',startServer:()=>'',pollEventsJson:()=>'[]',
    version:()=>'',profile:()=>'',defaultHome:()=>'',serverUrl:()=>'',port:()=>0,
  });
  store.management.plugins.set(plugins);
  store.activeSessionId.set('root');
  store.transcript.update(t=>({...t,sessionId:'root',model:'m',effort:'medium',title:'Agent tabs',subagents:['first','second'].map((id,i)=>({
    id,parentId:i?'first':'root',role:i?'Reviewer':'Researcher',status:i?'completed':'running',name:null,mode:'spawn',
    elapsedMs:null,createdAt:null,model:'',summary:'',tokens:0,updatedAt:0,
  }))}));
  return <Shell store={store}/>;
});
