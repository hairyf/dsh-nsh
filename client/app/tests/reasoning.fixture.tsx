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
          // The Host sends immediately when the previous turn has finished.
          mode: "now",
          createdAt: sent.timestamp,
        },
      ],
    }));
  });
  keymap.bind("mod+shift+6", () => {
    store.transcript.update((state) => ({ ...state, items: [...state.items, sent], queue: [] }));
  });
  keymap.bind("mod+shift+7", () => {
    store.transcript.update((state) => ({
      ...state,
      running: true,
      queue: [],
      turns: [
        ...state.turns.slice(0, 3),
        { turn: 4, start: Date.now() - 7000, startSeq: 40, endSeq: null, endReason: null },
      ],
      items: [
        ...state.items.slice(0, 6),
        sent,
        message(4, 42, "", { streaming: true, reasoning: "先核对示例。\n\n正在检查剩余的内容。" }),
      ],
    }));
  });
  keymap.bind("mod+shift+8", () => {
    store.transcript.update((state) => ({
      ...state,
      items: state.items.map((item) =>
        item.seq === 42 ? { ...item, text: item.text + "已核对示例，正在整理剩余内容。" } : item,
      ),
    }));
  });
  keymap.bind("mod+shift+0", () => {
    store.transcript.update((state) => ({
      ...state,
      running: true,
      queue: [],
      turns: [
        ...state.turns.slice(0, 3),
        { turn: 4, start: Date.now() - 7000, startSeq: 40, endSeq: null, endReason: null },
      ],
      items: [
        ...state.items.slice(0, 6),
        sent,
        message(4, 42, "", {
          streaming: true,
          tools: [
            {
              name: "bash",
              callId: "preview",
              callSeq: 42,
              resultSeq: null,
              status: "running",
              summary: "git status",
              failureCode: null,
              failureName: null,
              failureReason: null,
              resultMeta: null,
              argsPreview: "git status",
              outputPreview: "",
              durationMs: null,
              diff: [],
              cardKind: "",
              metadata: { command: "git status" },
            },
          ],
        }),
      ],
    }));
  });
  keymap.bind("mod+shift+9", () => {
    store.transcript.update((state) => ({
      ...state,
      running: false,
      items: state.items.map((item) => (item.seq === 42 ? { ...item, streaming: false } : item)),
      turns: state.turns.map((turn) =>
        turn.turn === 4 ? { ...turn, endSeq: 43, endReason: "completed", durationMs: 7000 } : turn,
      ),
    }));
  });
  return <Shell store={store} />;
});
