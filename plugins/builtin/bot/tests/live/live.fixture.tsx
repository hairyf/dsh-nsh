import { host, mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { startBuiltins } from "../../../../../client/inject/builtins";
import { ActionWatchers } from "../../../../../client/inject/action-watchers";
import type { DshStore } from "../../../../../client/shared/app-store";
import * as speech from "../../../speech/apply";
import { metadata } from "../../../speech/meta";
import type { ChatProps } from "../../app/contracts";
import { Header } from "../../app/conversation/header";
import { Composer } from "../../../../../client/app/features/chat/composer";
import { liveAction } from "../../app/live";
import { bindLiveDraft } from "../../app/live/draft";
import { botApi } from "../../shared/api";
import { bindLiveServices } from "../../shared/live/services";
import { inputBundle } from "../../shared/live/types";

mount(() => {
  const session = signal("first"),
    draft = signal(""),
    state = signal("none"),
    action = signal("");
  const engine = String(host.params.engine || "openai");
  let first = true;
  const store = {
    deviceScope: () => "A",
    engineReady: () => true,
    runtime: () => ({ connected: true, dshPid: 1, profile: "A" }),
    settings: () => ({ lang: "en", colorScheme: "dark", shortcuts: {} }),
    management: {
      plugins: () => [],
      bundles: () =>
        engine === "cascade"
          ? [{ name: inputBundle, installed: true, enabled: true, rows: [] }]
          : [],
    },
    async requestAsync(
      method: string,
      params: {
        body: { endpoint: string };
        action: string;
        engine: string;
        voice: string;
        sessionId: string;
        location: string;
      },
    ) {
      if (method === "voice/inputAvailable") return !host.params.denied;
      if (method === "voice/requestInput") return false;
      if (method === "voice/catalog")
        return {
          providers: [
            {
              id: "local",
              name: "Local",
              location: "host-local",
              languages: ["auto"],
              preparation: { phase: "ready" },
            },
          ],
          selection: { mode: "explicit", providerId: "local", language: "auto" },
          maxAudioBytes: 64000,
          maxDurationSeconds: 2,
        };
      if (method === "voice/start") {
        state.set(params.location);
        return true;
      }
      if (method === "voice/level") return new Promise(() => {});
      if (method === "voice/finish") return { text: "dictation" };
      if (method === "voice/cancel") return;
      if (method === "voice/liveStart") {
        state.set([params.engine, params.voice, params.sessionId].join("/"));
        return true;
      }
      if (method === "voice/livePoll") {
        if (!first) return new Promise(() => {});
        first = false;
        return { phase: "listening", peak: 0.35, transcript: "spoken", reply: "reply" };
      }
      if (method === "voice/liveControl") {
        action.set(params.action);
        return true;
      }
      if (method === "voice/liveStop") {
        state.set("stopped");
        return;
      }
      if (method === "dsh/http" && params.body.endpoint === "voice-status")
        return {
          ok: true,
          value: {
            prefs: {
              liveEngine: engine,
              liveInputMode: "vad",
              openaiRealtimeVoice: "verse",
              geminiRealtimeVoice: "Aoede",
              ttsEngine: "system",
              ttsVoice: "",
              ttsRate: 1,
            },
            realtime: {
              wsRelay: !host.params.noRelay,
              openai: { configured: !host.params.noKey, voices: ["verse"] },
              gemini: { configured: !host.params.noKey, voices: ["Aoede"] },
            },
            tts: {},
          },
        };
      throw Error(method);
    },
  } as unknown as DshStore;
  startBuiltins(store, [
    { metadata, ...speech },
    {
      metadata: { id: "live-test", packages: [], order: 101 },
      policy: "required",
      inject: {},
      apply: bindLiveServices,
    },
  ]);
  const chat = {
    store,
    api: botApi(store),
    target: { kind: "bot", id: "bot", name: "Long title for voice and navigation controls" },
    team: { bots: [], releaseNotes: { current: "0.5.0-alpha.5" } },
    compact: windowSize().width < 600,
    details: signal(false),
    back: () => {},
    t: (_: string, en: string) => en,
    openSettings: action.set,
  } as unknown as ChatProps;
  const editor = bindLiveDraft(
    chat,
    session,
    draft,
    draft.set,
    () => false,
    () => undefined,
  );
  return (
    <View style={{ flex: 1 }}>
      <ActionWatchers store={store} />
      <Header chat={chat} toggleDetails={() => {}} search={() => {}} />
      <Text>{state()}</Text>
      <Text>{action()}</Text>
      <Button testID="swap" onPress={() => session.set("second")}>
        Switch session
      </Button>
      <View style={{ flex: 1 }} />
      <Composer
        store={store}
        compact={chat.compact}
        sessionId={session}
        onOpenPage={() => {}}
        embedded={{
          testID: "bot",
          emptyAction: liveAction(chat, editor),
          placeholder: () => "Message",
          blocked: () => false,
          send: () => {},
          stop: () => {},
          textOnly: { value: draft, change: draft.set, sending: () => false, running: () => false },
        }}
      />
    </View>
  );
});
