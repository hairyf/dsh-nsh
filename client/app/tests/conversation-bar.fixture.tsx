import { host, keymap, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { Shell } from "../shell/shell";

// Drive changes from the runtime without sending a prompt or starting a server.
mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  Object.assign(snapshot.settings, { lang: "en", colorScheme: "system", defaultModel: "fixture/model" });
  snapshot.models = [
    { provider: "fixture", id: "model", label: "Model", efforts: [] },
    { provider: "fixture", id: "reasoner", label: "Reasoner", efforts: ["high"] },
  ];
  const catalog = { models: snapshot.models, skills: [], presets: [], errors: [], selection: null, defaultPreset: null };
  snapshot.runtime.connected = true;
  snapshot.sessions = snapshot.terminals = snapshot.pairedComputers = [];
  let timelineEnabled = true;
  const plugins = () => [
    { entryId: "timeline", moduleName: "@deepseek-ai/dsh-timeline", enabled: timelineEnabled },
  ];
  let retrySnapshot: unknown;
  let failSync = false;
  let waiting = false;
  const sends = signal(0);
  let release: (() => void) | undefined;
  let followError = "";
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatchAsync: host.params.slowSend
      ? async (action: string, params: string): Promise<string> => {
          if (action === "sessions/prompt") {
            sends.update((value) => value + 1);
            await new Promise<void>((resolve) => {
              release = resolve;
            });
            return JSON.stringify({ ok: true, value: retrySnapshot });
          }
          if (action === "sessions/get" && followError)
            return JSON.stringify({ ok: false, error: followError });
          return store.backend.dispatch(action, params);
        }
      : undefined,
    dispatch: (action, payload) => {
      if (action === "sessions/requestId") return JSON.stringify({ ok: true, value: "prompt" });
      if (action === "sessions/attachment") {
        return JSON.stringify({
          ok: true,
          value:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        });
      }
      if (action === "sessions/updateQueue") {
        const { op, id } = JSON.parse(payload);
        const chat = store.transcript();
        const queue = chat.queue.filter(
          (item) => op !== "resume" && !(op === "remove" && item.id === id),
        );
        retrySnapshot = { ...chat, running: op === "resume", queue };
        return JSON.stringify({ ok: true, value: queue });
      }
      if (action === "plugins/list") return JSON.stringify({ ok: true, value: plugins() });
      if (action === "plugins/bundles") return JSON.stringify({ ok: true, value: [] });
      if (action === "sessions/get" && (waiting || failSync)) {
        return JSON.stringify({
          ok: false,
          error: failSync ? "Connection lost" : "session/snapshot-pending",
        });
      }
      return JSON.stringify({
        ok: true,
        value:
          action === "settings/update"
            ? Object.assign(snapshot.settings, JSON.parse(payload))
            : action === "bootstrap"
              ? snapshot
              : action === "catalog/read"
                ? catalog
                : action === "sessions/get"
                  ? retrySnapshot
                  : null,
      });
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  store.management.plugins.set(plugins());
  keymap.bind(
    "mod+shift+t",
    () => {
      timelineEnabled = !timelineEnabled;
      store.management.plugins.set(plugins());
    },
    { when: "always", overFocused: true },
  );
  store.activeSessionId.set("conversation");
  store.transcript.update(t => ({ ...t, sessionId: "conversation", title: "你好~" }));
  retrySnapshot = store.transcript();
  let reads = 0;
  let running = false;
  keymap.bind("mod+shift+1", () => {
    waiting = true;
    const summary = {
      backend: "dsh",
      permission: "workspace-write",
      preset: "standard",
      state: "idle" as const,
      model: null,
      effort: null,
      cwd: null,
      workspaceId: null,
      folderId: null,
      parentSessionId: null,
      heldByPid: null,
      createdAt: 1,
      updatedAt: 1,
      preview: "",
      messageCount: 1,
      pinned: false,
      archived: false,
      unread: false,
    };
    store.sessions.set([
      { ...summary, id: "a", title: "First", state: running ? "running" : "idle" },
      { ...summary, id: "b", title: "Second" },
    ]);
    store.selectSession("a");
  });
  keymap.bind("mod+shift+2", () => {
    waiting = true;
    store.selectSession("b");
  });
  keymap.bind("mod+shift+5", () => {
    waiting = false;
    running = true;
    retrySnapshot = {
      ...store.transcript(),
      running,
      workingActivity: "Reviewing config",
      todos: [{ id: "test", title: "Run tests", status: "in_progress" }],
    };
    store.refreshActiveTranscript();
  });
  keymap.bind("mod+shift+6", () => {
    waiting = false;
    retrySnapshot = {
      ...store.transcript(),
      items: store.transcript().items.map((item) => ({ ...item, reasoning: "x".repeat(150_000) })),
    };
    store.refreshActiveTranscript();
  });
  keymap.bind("mod+shift+3", () => {
    waiting = false;
    failSync = false;
    reads++;
    const progress = reads <= 2;
    retrySnapshot = {
      ...store.transcript(),
      model: progress ? "fixture/reasoner" : "fixture/model",
      effort: progress ? "high" : "",
      planMode: progress,
      todos: progress
        ? ["Review config", "Apply changes", "Verify startup"].map((title) => ({
            id: title,
            title,
            status: "completed",
          }))
        : [],
      goal: { ...store.transcript().goal, active: progress, objective: "Fix startup" },
      timeline: {
        ...store.transcript().timeline,
        activePlanId: progress ? "plan" : null,
        planTitle: "Startup plan",
        progressPercent: 75,
        tasks: progress ? [{ id: "check", title: "Run checks", status: "active" }] : [],
      },
      artifacts: progress ? [{ id: "file", name: "Report", path: "report.md", endSeq: 1 }] : [],
      items: [
        {
          id: "reply",
          seq: 1,
          turn: 1,
          role: "user",
          text: "Snapshot " + reads,
          tools: [],
          attachments: [],
          dshUiBlocks: [],
          dshAppBlocks: [],
        },
      ],
    };
    store.refreshActiveTranscript();
  });
  keymap.bind("mod+shift+8", () => {
    store.updateSettings({ transcriptView: "standard" });
    const sessionStats = {
      turns: 76,
      steps: 129,
      decodeTokens: 300,
      decodeMs: 6000,
      toolMs: 62000,
      llmMs: 9000,
      ttftMs: 3000,
      ttftSteps: 2,
    };
    store.transcript.update((t) => ({ ...t, metrics: { ...t.metrics, sessionStats } }));
  });
  keymap.bind("mod+shift+0", () => {
    store.updateSettings({ transcriptView: "compact" });
  });
  keymap.bind("mod+shift+7", () => {
    retrySnapshot = {
      ...store.transcript(),
      backend: "dsh",
      queue: [
        {
          id: "q",
          requestId: "r",
          inboxId: "q",
          slot: "next-turn",
          text: "Queued request",
          sourceKind: "user",
          attachments: [],
        },
        {
          id: "photo",
          requestId: "image",
          inboxId: "photo",
          slot: "next-turn",
          text: "Check the image",
          sourceKind: "user",
          attachments: [
            {
              type: "image",
              attachment: {
                name: "preview.png",
                attachmentId: "img",
                mediaType: "image/png",
                bytes: 68,
              },
            },
          ],
        },
      ],
    };
    store.refreshActiveTranscript();
  });
  keymap.bind("mod+shift+4", () => store.activateDevice("another"));
  const interrupt = () => {
    failSync = false;
    retrySnapshot = { ...store.transcript(), turnError: "AUTH: 403 denied" };
    store.refreshActiveTranscript();
  };
  const draft = (lang: "zh-CN" | "en") => {
    store.updateSettings({ lang });
    store.newDraft();
  };
  const longTitle = () => {
    store.management.plugins.set(plugins());
    keymap.bind(
      "mod+shift+t",
      () => {
        timelineEnabled = !timelineEnabled;
        store.management.plugins.set(plugins());
      },
      { when: "always", overFocused: true },
    );
    store.activeSessionId.set("conversation");
    store.transcript.update((chat) => ({
      ...chat,
      sessionId: "conversation",
      title: "项目规划与进度安排".repeat(30),
      model: "DeepSeek-V4-Flash-Long-Context",
    }));
  };
  const approval = {
    eventId: "approval", sessionId: "conversation", clientId: "fixture", toolName: "Read",
    reason: "Review notes", callId: null, diffPreview: [], createdAt: 1,
  };
  keymap.bind("mod+shift+9", () => {
    const chat = store.transcript();
    const request = { ...approval, sessionId: chat.sessionId };
    const question = { ...request, questions: [{ id: "q", header: "Input", question: "Proceed?", options: [] }] };
    if (chat.approvals.length) retrySnapshot = { ...chat, running: false, approvals: [], turnError: "AUTH" };
    else if (chat.questions.length) retrySnapshot = { ...chat, questions: [], approvals: [request] };
    else retrySnapshot = { ...chat, running: true, questions: [question] };
    store.refreshActiveTranscript();
  });
  const advance = () => {
    const chat = store.transcript();
    if (!chat.running) store.transcript.set({ ...chat, running: true });
    else if (!chat.workingActivity) store.transcript.set({ ...chat, workingActivity: "Reviewing notes" });
    else if (!chat.approvals.length) store.transcript.set({ ...chat, approvals: [approval] });
    else store.transcript.set({ ...chat, running: false, workingActivity: "", approvals: [] });
  };
  return (
    <View style={{ flex: 1 }}>
      <Shell store={store} />
      <If when={host.params.slowSend}>
        <View style={{ flexDirection: "row", gap: 4 }}>
          <Text>{"Sent " + sends()}</Text>
          <Button testID="release-send" onPress={() => release?.()}>
            <Text>Release</Text>
          </Button>
          <Button
            testID="drop-follow"
            onPress={() => {
              followError =
                "session/follow disconnected: read: WebSocket protocol error: Connection reset without closing handshake";
              store.refreshActiveTranscript();
            }}
          >
            <Text>Drop</Text>
          </Button>
          <Button
            testID="restore-follow"
            onPress={() => {
              followError = "";
            }}
          >
            <Text>Restore</Text>
          </Button>
          <Button testID="poll-follow" onPress={() => store.tick()}>
            <Text>Poll</Text>
          </Button>
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button testID="fixture-work" onPress={advance}>
          <Text>
            {store.transcript().approvals.length
              ? "Approval"
              : store.transcript().workingActivity
                ? "Activity"
                : store.transcript().running
                  ? "Running"
                  : "Idle"}
          </Text>
        </Button>
        <Button onPress={() => store.runtime.update((r) => ({ ...r, connected: !r.connected }))}>
          <Text>Toggle link</Text>
        </Button>
        <Button onPress={() => store.starting.update((value) => !value)}>
          <Text>Start</Text>
        </Button>
        <Button onPress={() => store.syncing.update((value) => !value)}>
          <Text>Sync</Text>
        </Button>
        <Button onPress={() => store.syncError.set("timeout")}>
          <Text>Fail sync</Text>
        </Button>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button testID="fixture-zh" onPress={() => draft("zh-CN")}>
          <Text>ZH</Text>
        </Button>
        <Button testID="fixture-en" onPress={() => draft("en")}>
          <Text>EN</Text>
        </Button>
        <Button testID="fixture-long" onPress={longTitle}>
          <Text>Long</Text>
        </Button>
        <Button onPress={interrupt}>
          <Text>Interrupt</Text>
        </Button>
        <Button
          onPress={() => {
            failSync = true;
            store.refreshActiveTranscript();
          }}
        >
          <Text>Offline</Text>
        </Button>
        <Button
          onPress={() =>
            store.showNotice("Upload failed", "Long detail ".repeat(50).trim(), "error")
          }
        >
          <Text>Toast</Text>
        </Button>
      </View>
    </View>
  );
});
