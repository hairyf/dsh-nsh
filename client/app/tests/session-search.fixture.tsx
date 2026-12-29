import { mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { createDshStore } from "../../shared/app-store";
import type { TranscriptItem, TranscriptState } from "../../shared/domain-types";
import { MessageList } from "../features/chat/message-list";
import { SessionSearch } from "../features/sessions/session-search";

mount(() => {
  const visible = signal(true);
  const sessions = [
    { id: "s", title: "项目记录", state: "idle", archived: false, backend: "dsh", updatedAt: 1 },
    { id: "a", title: "历史记录", state: "idle", archived: true, backend: "dsh", updatedAt: 2 },
  ];
  const items = Array.from({ length: 70 }, (_, seq): TranscriptItem => ({
    id: "m" + seq,
    seq,
    turn: seq,
    role: seq === 9 ? "assistant" : "user",
    text: seq === 9 ? "第一次同步完成" : seq === 45 ? "第二次同步完成" : "记录 " + seq,
    streaming: false,
    interrupted: false,
    isFinalAnswer: false,
    feedbackMessageId: null,
    requestId: null,
    forkAtSeq: null,
    feedback: null,
    timestamp: 0,
    model: null,
    reasoning: null,
    reasoningTranslated: null,
    reasoningTokens: null,
    tools: [],
    attachments: [],
    dshUiBlocks: [],
    dshAppBlocks: [],
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    durationMs: 0,
    versionIndex: 1,
    versionCount: 1,
  }));
  let ready = false,
    query = "",
    indexing = false;
  let blank: TranscriptState;
  const store = createDshStore({
    bootstrapJson: () =>
      JSON.stringify({
        runtime: { connected: true, profile: "test", dshPid: 1 },
        settings: { lang: "zh-CN", colorScheme: "system" },
        sessions,
        terminals: [],
        workspaces: [],
        folders: [],
        pairedComputers: [],
        models: [],
        skills: [],
        shells: [],
        channels: [],
        presets: [],
        permissions: [],
        remoteHosts: [],
      }),
    dispatch(action, args) {
      const params = JSON.parse(args);
      const ok = (value: unknown) => JSON.stringify({ ok: true, value });
      switch (action) {
        case "sessions/list":
          return ok(sessions);
        case "sessions/search":
          if (params.inventory) return ok({ titles: sessions.map((s) => [s.id, s.title]) });
          query = params.query;
          indexing = query === "第一次" && !params.continuation;
          return ok({ id: "job" });
        case "sessions/searchPoll":
          if (indexing) return ok({ status: "ready", indexing, items: [], hasMore: false });
          if (query === "第一次")
            return ok({
              status: "ready",
              items: [{ sessionId: "s", snippet: "第一次同步完成", messageId: "m9" }],
              hasMore: false,
            });
          return ok({
            status: "ready",
            hasMore: false,
            items:
              query === "同步完成"
                ? [
                    { sessionId: "s", snippet: "第一次同步完成" },
                    { sessionId: "a", snippet: "第二次同步完成" },
                  ]
                : [],
          });
        case "sessions/searchArchive":
          return ok({ owner: "device", canDelete: false });
        case "sessions/archive":
          sessions[1].archived = false;
          return ok(true);
        case "sessions/get":
          if (!ready) return JSON.stringify({ ok: false, error: "session/snapshot-pending" });
          return ok({ ...blank, sessionId: params.sessionId, items });
        default:
          return ok(null);
      }
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "test",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  blank = store.transcript();
  return (
    <View style={{ flex: 1 }}>
      <If when={!!store.activeSessionId()}>
        <MessageList store={store} compact={windowSize().width < 600} />
      </If>
      <Button
        testID="sync"
        onPress={() => {
          ready = true;
          store.refreshActiveTranscript();
        }}
      >
        <Text>同步</Text>
      </Button>
      <Button testID="search" onPress={() => visible.set(true)}>
        <Text>搜索</Text>
      </Button>
      <Button
        testID="leave"
        onPress={() => {
          store.newDraft();
          ready = false;
          visible.set(true);
        }}
      >
        <Text>切换对话</Text>
      </Button>
      <SessionSearch
        store={store}
        open={visible()}
        close={() => visible.set(false)}
        navigate={() => {}}
      />
    </View>
  );
});
