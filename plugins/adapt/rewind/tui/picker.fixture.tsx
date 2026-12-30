import { keymap, mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../../client/shared/app-store";
import type { BootstrapSnapshot, TranscriptItem } from "../../../../client/shared/domain-types";
import { Shell } from "../../../../client/tui/layout/shell";

function message(seq: number, text: string): TranscriptItem {
  return {
    id: String(seq), seq, role: seq % 2 ? "user" : "assistant", text, turn: Math.ceil(seq / 2),
    streaming: false, timestamp: Date.now(), attachments: [], tools: [], dshUiBlocks: [], dshAppBlocks: [],
  } as unknown as TranscriptItem;
}

mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  Object.assign(snapshot.settings, {
    lang: "zh-CN",
    minimal: true,
    vimMode: false,
    smoothStreaming: false,
    turnUsageRow: false,
    onboardingDone: true,
  });
  snapshot.settings.sidePanel.open = false;
  const items = [
    message(1, "查一下文档搜索为什么区分大小写。"),
    message(2, "搜索直接比较了输入和标题。可以在比较前统一转成小写，保留原标题用于展示。"),
    message(3, "修复搜索，顺便忽略首尾空格。"),
    message(4, "已更新 src/search.ts。搜索「 Atlas 」和「atlas」会得到相同的结果。"),
    message(5, "补充测试并运行搜索用例。"),
    message(6, "新增了大小写、空格和空输入 3 个用例，12 项测试全部通过。"),
  ];
  let fail = false;
  let unavailable = false;
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, raw) {
      const params = JSON.parse(raw);
      if (action === "sessions/rewindAvailable") {
        const ready = !unavailable;
        unavailable = false;
        return ok(ready);
      }
      if (action === "sessions/get") return ok(store.transcript());
      if (action === "sessions/rewindPreview" && params.sessionId === "atlas") {
        if (fail) { fail = false; return JSON.stringify({ ok: false, error: "offline" }); }
        return ok({ token: String(params.seq), withdraw: items[params.seq - 1], files: {
          available: true, changes: [{ action: "restore", path: "src/search.ts" }, { action: "delete", path: "tests/search.test.ts" }], skipped: [],
        } });
      }
      if (action === "sessions/rewindCommit" && params.sessionId === "atlas") {
        store.transcript.update(state => ({ ...state, title: params.mode, items: items.filter(item => item.seq < Number(params.token)) }));
        return ok({ conversation: { rewound: true }, files: { applied: true, skipped: [], failed: [] } });
      }
      if (action === "sessions/retractSteering" && params.sessionId === "atlas" && params.id === "waiting") {
        store.transcript.update(state => ({ ...state, title: "retracted", queue: [] }));
        return ok({ complete: true });
      }
      return ok([]);
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "test", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.activeSessionId.set("atlas");
  store.transcript.update(state => ({ ...state, sessionId: "atlas", title: "Atlas · 文档搜索", cwd: "Atlas", model: "deepseek-v4-pro", items }));
  keymap.bind({
    "alt+1": () => { fail = true; },
    "alt+3": () => { unavailable = true; },
    "alt+2": () => store.transcript.update(state => ({ ...state, running: true, queue: [{
      id: "waiting", requestId: "request", inboxId: "waiting", slot: "next-step", sourceKind: "user",
      text: "检查一下空输入。", attachments: [], failed: false, failureSeq: null, createdAt: Date.now(), mode: "steer",
    }] })),
  }, { when: "always", overFocused: true });
  return <Shell store={store} />;
});
