import { host, mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot, TranscriptState } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

// No real host, system clipboard, gateway or account operations.
mount(() => {
  const native = new Backend();
  if (typeof native.sessionImage !== "function") throw new Error("Native session image bridge unavailable");
  const snapshot: BootstrapSnapshot = JSON.parse(native.bootstrapJson());
  Object.assign(snapshot.settings, { lang: "zh-CN", transcriptView: "standard", colorScheme: "system" });
  snapshot.runtime.connected = true;
  if (host.params.documents) {
    snapshot.workspaces = [{ id: "project", name: "project", path: "/project", execHostId: null, gitBranch: null, order: 0 }];
    if (host.params.autoOpen) delete snapshot.settings.fileLinkOpenBehavior;
    else snapshot.settings.fileLinkOpenBehavior = "inline_preview";
  }
  snapshot.sessions = [{ title: "附件预览", id: "demo", state: "running", createdAt: 10, updatedAt: Date.now(), unread: false, pinned: false,
    archived: false, heldByPid: null, preview: "", backend: "dsh", model: null, effort: null, preset: "standard", permission: "workspace-write",
    folderId: null, parentSessionId: null, workspaceId: null, cwd: "/project", messageCount: 1 }];
  if (host.params.jump) snapshot.sessions.push({ ...snapshot.sessions[0], id: "other", title: "另一条会话", state: "idle" });
  const ok = (value: unknown) => JSON.stringify({ok:true, value});
  let state: TranscriptState;
  const receipts: string[] = [];
  let release: (() => void) | undefined;
  let retry = false;
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    async dispatchAsync(action, args) {
      if (action === "files/openAttachment") return ok(JSON.parse(args).attachmentId === "resume");
      if (host.params.find && action === "files/searchText") return ok({
        items: [{ path: "docs/example.md", line: 2, snippet: "简历正文" }], truncated: false,
      });
      if (host.params.find && action === "files/search") return ok([{ name: "简历.md", path: "docs/简历.md", isDir: false }]);
      if (action === "files/open") {
        const { sessionId, cwd, preference } = JSON.parse(args);
        if (sessionId !== "demo" || cwd !== "/project") throw Error("wrong workspace");
        if (host.params.autoOpen) {
          if (preference !== "auto") throw Error("missing default preference");
          if (host.params.autoOpen === "legacy") return JSON.stringify({ ok: false, error: "unknown dispatch action: files/open" });
          if (host.params.autoOpen === "failure") return JSON.stringify({ ok: false, error: "files/open-failed" });
          return ok({ action: "opened_external" });
        }
        if (preference === "external_app") return ok({ action: "revealed_in_file_manager" });
        if (preference !== "inline_preview") throw Error("unexpected preference");
        return ok({ action: "inline_preview" });
      }
      if (action === "files/preview") {
        const { sessionId, attachmentId, path, data, cwd } = JSON.parse(args);
        if (data) return native.dispatchAsync(action, args);
        if (sessionId !== "demo") throw Error("wrong session");
        if (attachmentId === "slow") await new Promise<void>(resolve => { release = resolve; });
        if (attachmentId === "retry" && !retry) {
          retry = true;
          throw Error("attachment/unavailable");
        }
        if (attachmentId) return ok({ name: "简历.docx", kind: "document", content: "# 中文文档 " + attachmentId });
        if (cwd !== "/project") throw Error("wrong workspace");
        if (path === "docs/example.md" && JSON.parse(args).source) return ok({ name: path, kind: "text", content: "标题\n简历正文" });
        if (path === "预算.xlsx") return ok({ name: path, kind: "table", rows: [["项目", "金额"], ["研发", "10"]] });
        if (path === "汇报.pptx") return ok({ name: path, kind: "document", content: "# 幻灯片" });
        throw Error("unexpected path " + path);
      }
      return this.dispatch(action, args);
    },
    async sessionImage(sid, id) {
      if (sid !== "demo" || id !== "sunset") throw new Error("wrong scope");
      return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAMAAAAO0sygAAAADFBMVEX0vJH/8sSyaWlVPVQsXmdJAAAAdklEQVR4nO3SwQqAIBBFUe3+/z+HVaql6czQovAtYgjuoUVu7jPzYcbcQlgBn/YCgBHACAAOA8AGCIRKT3gqASKA0/yJe8/xHfJRAJgBtD3xUvakU9eT38s5QV8A1430j0CDQADQy7vAjUAMZFD9/SjQ2gR+AaxisgrvjL1stgAAAABJRU5ErkJggg==";
    },
    dispatch(action, args) {
      const params = JSON.parse(args);
      if (host.params.find && action === "sessions/list") return ok(snapshot.sessions);
      if (host.params.find && action === "sessions/search") return ok(params.inventory ? { titles: snapshot.sessions.map(s => [s.id, s.title]) } : { id: "lookup" });
      if (host.params.find && action === "sessions/searchPoll") return ok({ status: "ready", items: [{ sessionId: host.params.jump ? "other" : "demo", snippet: "**简历** 评分如下。" }] });
      if (host.params.find && action === "sessions/get") {
        if (params.sessionId === "demo") return ok(state);
        const user = { ...state.items[0], attachments: [], text: "简历第一轮" };
        return ok({ ...state, sessionId: "other", title: "另一条会话", artifacts: [], items: [user,
          { ...state.items[1], text: "好的。" },
          { ...user, id: "other-user", seq: 5, turn: 2, text: "请再看看。" },
          { ...state.items[1], id: "other-answer", seq: 6, turn: 2, text: "**简历**\n\n评分如下。" },
        ], turns: [...(state.turns ?? []), { turn: 2, start: Date.now(), startSeq: 5, endSeq: 6, endReason: "completed", durationMs: 1000 }] });
      }
      if (action === "settings/update") return ok(Object.assign(snapshot.settings, params));
      if (action === "workspaces/list") return ok(snapshot.workspaces);
      if (action === "files/list" || action === "files/search") return ok([]);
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
  if (host.params.documents) {
    if (host.params.noWorkspace) state.cwd = null;
    state.items[0].text = host.params.find ? "帮我看一下简历。请给简历评分。" : "帮我看一下简历。";
    state.items[0].attachments = ["slow", "resume", "retry"].map(id => ({
      id, mediaType: "application/octet-stream", sizeBytes: 1024, name: id === "resume" ? "【测试】简历 [2].docx" : id + ".docx", path: null,
    }));
    state.items.push({ ...state.items[0], seq: 3, id: "docs", role: "assistant", attachments: [],
      text: "[预算表](file:///project/%E9%A2%84%E7%AE%97.xlsx)\n\n[越界](../private.md)" });
    state.artifacts = [{ id: "slides", endSeq: 3, name: "汇报.pptx", path: "汇报.pptx", kind: "file", description: null, sizeBytes: 0, updatedAt: 0 }];
    if (host.params.find) state.items[1].text = "**简历** 评分如下。";
  }
  store.transcript.set(state);
  if (host.params.documents) return <View class="flex-1">
    <View class="flex-row gap-2">
      <Button testID="release" onPress={() => release?.()}><Text>Release</Text></Button>
      <Button testID="switch" onPress={() => store.newDraft("/project")}><Text>Switch</Text></Button>
    </View>
    <Shell store={store} />
  </View>;
  return <Shell store={store} />;
});
