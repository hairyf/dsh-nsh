import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// A selected conversation without starting the runtime, creating a session
// on disk or depending on the machine's conversation history.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "en";
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  snapshot.shells = ["fixture-shell"];
  let n = 0;
  const ok = (value:unknown) => JSON.stringify({ok:true,value});
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      const {id} = JSON.parse(args);
      if (action === "terminal/create") return ok({id:String(++n),shell:"fixture-shell",title:"Shell "+n,cols:80,rows:24,running:true});
      if (action === "terminal/read") return ok({id,offset:0,data:"",reset:false,running:true,title:"Shell "+id,cols:80,rows:24});
      if (action.startsWith("terminal/")) return ok({ok:true});
      if (action === "git/review") return ok({files:[],fingerprint:"fixture"});
      if (action === "bootstrap") return ok(snapshot);
      return ok(null);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  const sessionId = "detail-panel-test";
  store.activeSessionId.set(sessionId);
  store.transcript.update(t => ({ ...t, sessionId, title: "Panel motion" }));
  return <Shell store={store} />;
});
