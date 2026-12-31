import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { Composer } from "../../../../client/app/features/chat/composer";
import type { DshStore } from "../../../../client/shared/app-store";
import { FixtureRoot } from "../../bot/tests/fixtures/settings-fixture";
import { ActionWatchers } from "../../../../client/inject/action-watchers";
import { inputBundle, speech } from "../shared/speech-state";

// Both transports stay in memory. Finish deliberately resolves even after cancel.
mount(() => {
  const device = signal("A"),
    bot = signal(true),
    enabled = signal(true),
    connected = signal(true);
  const classic = signal("classic"),
    side = signal("child"),
    notice = signal(""),
    sent = signal("none");
  const cancelled = signal(0),
    levels = signal(0),
    finishes = signal(0);
  let permitted = true,
    prepared = true,
    denied = false,
    current = "";
  let complete: (value: { text: string }) => void;
  const store = {
    settings: () => ({ lang: "en", hardwareEnterSends: true, shortcuts: {} }),
    runtime: () => ({ connected: connected(), profile: device(), dshPid: 1 }),
    deviceScope: device,
    engineReady: connected,
    management: {
      bundles: () => [{ name: inputBundle, installed: true, enabled: enabled(), rows: [] }],
      plugins: () => [],
    },
    draft: classic,
    draftGeneration: () => 1,
    draftImages: () => [],
    draftComments: () => [],
    sending: () => false,
    canResumeQueue: () => false,
    syncing: () => false,
    syncError: () => "",
    starting: () => false,
    transcript: () => ({
      sessionId: "s",
      backend: "dsh",
      goal: {},
      todos: [],
      approvals: [],
      questions: [],
      timeline: { tasks: [] },
    }),
    activeSessionId: () => "s",
    sessions: () => [{ id: "s" }],
    workspaces: () => [],
    currentModel: () => null,
    quotedText: () => null,
    choiceName: () => "Default",
    showNotice: (_title: string, message: string) => notice.set(message),
    async requestAsync(method: string, request: any) {
      if (method === "voice/catalog")
        return {
          providers: [
            {
              id: "local",
              name: "Local ASR",
              location: "host-local",
              languages: ["auto", "zh"],
              preparation: { phase: prepared ? "ready" : "failed" },
            },
          ],
          selection: { mode: "explicit", providerId: "local", language: "zh" },
          maxAudioBytes: 64000,
          maxDurationSeconds: 1.5,
        };
      if (method === "voice/inputAvailable") return permitted;
      if (method === "voice/start") {
        if (denied) {
          permitted = false;
          return false;
        }
        if (
          !request.requestId ||
          request.language !== "zh" ||
          request.location !== "host-local" ||
          request.maxDurationSeconds !== 1.5 ||
          request.providerId !== "local" ||
          current
        )
          throw Error("wrong recording");
        current = request.requestId;
        return true;
      }
      if (method === "voice/cancel") {
        if (current === request.requestId) current = "";
        cancelled.update((n) => n + 1);
        return;
      }
      if (method === "voice/level" && current === request.requestId) {
        levels.update((n) => n + 1);
        return { peak: 0.16, full: false };
      }
      if (method === "voice/finish" && current === request.requestId) {
        finishes.update((n) => n + 1);
        current = "";
        return new Promise((resolve) => {
          complete = resolve;
        });
      }
      if (method === "dsh/rpc") return { values: { turnOutline: [] } };
      if (method !== "dsh/http") throw Error(method);
      const { endpoint, payload } = request.body;
      const ok = (value: unknown) => ({ ok: true, value });
      if (endpoint === "notices") return ok({ boot: "voice", seq: 0, reset: true, notices: [] });
      if (endpoint === "state")
        return ok({
          revision: 1,
          bots: [{ id: "a", name: "Atlas", sessionId: "s" }],
          rooms: [{ id: "g", name: "Group", members: ["a"], admin: "a" }],
          agents: [{ id: "writer", name: "Writer", sessions: ["w"] }],
          work: { bots: {}, approvals: [] },
          sideChats: {
            a: [
              { id: "first", entries: [{ id: "q", status: "answered", question: "Progress?", answer: "Checked" }] },
              { id: "second", entries: [] },
            ],
          },
        });
      if (endpoint === "session-page") return ok({ records: [] });
      if (endpoint === "chat")
        return ok({ sessionId: "s", items: [{ kind: "bot", id: "reply", text: "Hello" }] });
      if (endpoint === "room-chat")
        return ok({ roomId: "g", items: [{ kind: "bot", text: "Group answer" }] });
      if (endpoint === "agent-chat")
        return ok({ sessionId: "w", items: [{ kind: "bot", text: "Agent answer" }] });
      if (endpoint === "send" || endpoint === "side-ask") {
        sent.set(`${payload.chatId || payload.sessionId}:${payload.text}`);
        return ok(true);
      }
      throw Error(endpoint);
    },
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  const child = { ...store, draft: side };
  const actions: Record<string, () => void> = {
    finish: () => complete({ text: " spoken " }),
    fail: () => complete({ text: "" }),
    device: () => device.set(device() === "A" ? "B" : "A"),
    mode: () => bot.set(!bot()),
    disable: () => enabled.set(!enabled()),
    disconnect: () => connected.set(!connected()),
    deny: () => {
      denied = true;
    },
    permission: () => {
      permitted = !permitted;
      void speech(store).refreshInput();
    },
    prepare: () => {
      prepared = !prepared;
      void speech(store).refreshInput();
    },
  };
  return (
    <View style={{ flex: 1 }}>
      <ActionWatchers store={store} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={Object.keys(actions)} key={(name) => name}>
          {(name) => (
            <Button testID={name()} onPress={actions[name()]}>
              {name()}
            </Button>
          )}
        </Each>
      </View>
      <Text>{`Cancel ${cancelled()} Finish ${finishes()} Meter ${levels() > 0}`}</Text>
      <Text>{`Sent ${sent()}`}</Text>
      <Text>{notice()}</Text>
      <If
        when={bot()}
        else={
          <View style={{ flex: 1 }}>
            <Composer store={store} compact onOpenPage={() => {}} />
            <Composer
              store={child}
              compact
              onOpenPage={() => {}}
              embedded={{
                testID: "side",
                placeholder: () => "Side",
                blocked: () => false,
                send: sent.set,
                stop: () => {},
              }}
            />
          </View>
        }
      >
        <Each of={[device()]} key={(id) => id}>
          {(id) => (
            <FixtureRoot
              store={store}
              scope={"asr-" + id()}
              compact={windowSize().width < 640}
              notificationPath={() => undefined}
              consumeNotification={() => {}}
              switchMode={actions.mode}
            />
          )}
        </Each>
      </If>
    </View>
  );
});
