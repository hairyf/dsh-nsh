import { keymap, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { TranscriptItem } from "../../shared/domain-types";
import { Shell } from "../shell/shell";

// Local snapshots only. No runtime start, prompt dispatch or persisted change.
mount(() => {
  const backend = new Backend();
  const snapshot = JSON.parse(backend.bootstrapJson());
  snapshot.runtime.connected = true;
  Object.assign(snapshot.settings, { lang: "zh-CN", transcriptView: "standard", thinkingFold: true, collapseTiming: "completion" });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot), dispatch: () => JSON.stringify({ ok:true, value:null }),
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  const message = (turn: number, seq: number, text: string, extra: Partial<TranscriptItem>): TranscriptItem => ({
    id: `msg-${seq}`, seq, turn, role: "assistant", text, streaming: false, interrupted: false, isFinalAnswer: false,
    feedbackMessageId:null, requestId:null, forkAtSeq:null, feedback:null, timestamp:Date.now(), model:null,
    reasoning:null, reasoningTranslated:null, reasoningTokens:null, tools:[], attachments:[], dshUiBlocks:[], dshAppBlocks:[],
    inputTokens:0, outputTokens:0, cacheReadTokens:0, durationMs:1500, versionIndex:1, versionCount:1, ...extra,
  });
  store.activeSessionId.set("preview");
  store.transcript.update(s => ({ ...s, sessionId:"preview", title:"展示测试", turns:[1,2,3].map(turn => ({
    turn, start:Date.now(), startSeq:turn * 10, endSeq:turn * 10 + 3, endReason:"completed", durationMs:1500,
  })), items:[
    message(1,11,"检查示例",{role:"user"}),
    message(1,12,"已检查示例。",{reasoning:"**示例标题**\n\n- 示例条目",reasoningTokens:43}),
    message(2,21,"只有计数",{role:"user"}), message(2,22,"没有正文记录。",{reasoningTokens:93}),
    message(3,31,"普通回复",{role:"user"}), message(3,32,"你好。",{reasoningTokens:0}),
  ] }));
  const sent = message(4, 41, "继续", { role: "user", requestId: "prompt" });
  keymap.bind("mod+shift+5", () => {
    store.transcript.update((state) => ({
      ...state,
      queue: [
        {
          id: "waiting",
          requestId: "prompt",
          inboxId: null,
          slot: null,
          failed: false,
          failureSeq: null,
          attachments: [],
          sourceKind: "user",
          text: sent.text,
          mode: "queue",
          createdAt: sent.timestamp,
        },
      ],
    }));
  });
  keymap.bind("mod+shift+6", () => {
    store.transcript.update((state) => ({ ...state, items: [...state.items, sent], queue: [] }));
  });
  return <Shell store={store} />;
});
