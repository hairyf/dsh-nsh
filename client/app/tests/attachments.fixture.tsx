import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot, TranscriptState } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

// No real host, system clipboard, gateway or account operations.
mount(() => {
  const native = new Backend();
  if (typeof native.sessionImage !== "function") throw new Error("Native session image bridge unavailable");
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  Object.assign(snapshot.settings, { lang: "zh-CN", activeBackend: "dsh", transcriptView: "standard", colorScheme: "system" });
  snapshot.runtime.connected = true;
  snapshot.sessions = [{ title: "附件预览", id: "demo", state: "running", createdAt: 10, updatedAt: Date.now(), unread: false, pinned: false,
    archived: false, heldByPid: null, preview: "", backend: "dsh", model: null, effort: null, preset: "standard", permission: "workspace-write",
    folderId: null, parentSessionId: null, workspaceId: null, cwd: "/project", messageCount: 1 }];
  const ok = (value: unknown) => JSON.stringify({ok:true, value});
  let state: TranscriptState;
  const receipts: string[] = [];
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    async sessionImage(sid, id) {
      if (sid !== "demo" || id !== "sunset") throw new Error("wrong scope");
      return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAMAAAAO0sygAAAADFBMVEX0vJH/8sSyaWlVPVQsXmdJAAAAdklEQVR4nO3SwQqAIBBFUe3+/z+HVaql6czQovAtYgjuoUVu7jPzYcbcQlgBn/YCgBHACAAOA8AGCIRKT3gqASKA0/yJe8/xHfJRAJgBtD3xUvakU9eT38s5QV8A1430j0CDQADQy7vAjUAMZFD9/SjQ2gR+AaxisgrvjL1stgAAAABJRU5ErkJggg==";
    },
    dispatch(action, args) {
      const params = JSON.parse(args);
      if (action.startsWith("remote/gateway")) return ok({ id: "local", name: "Windows", listening: false,
        port: null, addresses: [], firewall: null, pairing: null, devices: [],
        relay: { enabled: false, status: "off", url: null, hasToken: false, error: null } });
      if (action === "sessions/requestId") return ok("test-request");
      if (action === "sessions/uploadImage" || action === "sessions/uploadFile") {
        if (params.sessionId !== "demo" || !params.data) throw new Error("bad upload");
        receipts.push(action);
        return ok({type:"file",receiptId:action});
      }
      if (action === "sessions/prompt") {
        if (params.text !== "" || params.requestId !== "test-request" || !receipts.length ||
          receipts.join() !== params.attachments.map((a: { receiptId:string }) => a.receiptId).join()) throw new Error("bad prompt");
        return ok(state);
      }
      return ok(null);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.activeSessionId.set("demo");
  state = { ...store.transcript(), sessionId: "demo", title: "附件预览", backend: "dsh", cwd: "/project",
    turns:[{turn:1,start:Date.now(),startSeq:1,endSeq:3,endReason:"completed",durationMs:1000}], items:[{
      id:"sample",seq:2,turn:1,role:"user",text:"这张图片里有什么？",streaming:false,interrupted:false,isFinalAnswer:false,
      feedbackMessageId:null,requestId:null,forkAtSeq:null,feedback:null,timestamp:Date.now(),model:null,
      reasoning:null,reasoningTranslated:null,reasoningTokens:null,tools:[],dshUiBlocks:[],dshAppBlocks:[],
      inputTokens:0,outputTokens:0,cacheReadTokens:0,durationMs:0,versionIndex:1,versionCount:1,
      attachments:[{id:"sunset",mediaType:"image/png",sizeBytes:199,name:"sunset.png",width:64,height:36,path:null}],
    }] };
  store.transcript.set(state);
  return <Shell store={store} />;
});
