import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { keymap, mount, signal, Text, View, windowSize } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { TranscriptItem } from "../../../../client/shared/domain-types";
import { ComposerQueue } from "../../../../client/app/features/chat/composer-queue";
import { ChatMessage, UserMessage } from "../../../../client/app/features/chat/message-row";
import { ActionWatchers } from "../../../../client/inject/action-watchers";

mount(() => {
  const calls = signal("");
  const session = signal("original");
  const draft = signal("");
  const quote = signal<string | null>(null);
  const visible = signal(true);
  const pending = signal(false);
  const prompt = {
    id: "waiting", requestId: "request", inboxId: "waiting", slot: "next-step", sourceKind: "user",
    text: "插话内容", attachments: [], failed: false, failureSeq: null, createdAt: Date.now(), mode: "steer",
  };
  const notice = signal("");
  const message = {
    role: "user", text: "继续", id: "msg-3", seq: 3, forkAtSeq: 2, timestamp: Date.now(),
    attachments: [], tools: [], requestId: "prompt",
  } as unknown as TranscriptItem;
  let fail = false;
  let delay = false;
  let release: () => void;
  const store = {
    runtime: () => ({ connected: true, dshPid: 1 }), engineReady: () => true,
    settings: () => ({ lang: "zh-CN" }), deviceScope: () => "local",
    management: { bundles: () => [], plugins: () => [] },
    activeSessionId: session,
    transcript: () => ({
      sessionId: session(),
      backend: "dsh",
      items: [],
      queue: [prompt],
      running: true,
    }),
    sendMode: () => "steer",
    sending: () => false, syncing: () => false, syncError: () => "", draftGeneration: () => 1,
    draft, quotedText: quote, recentFiles: () => [], attachImages: () => {}, focusRequest: signal(0),
    refreshActiveTranscript: () => visible.set(false), showNotice: (_title: string, detail: string) => notice.set(detail),
    async requestAsync(method: string, body: Record<string, string | number>) {
      if (method === "sessions/rewindAvailable") return true;
      if (body.sessionId !== "original") throw Error("wrong target");
      if (method === "sessions/retractSteering" && body.id === prompt.id) {
        calls.set("retract");
        return { complete: true };
      }
      if (method === "sessions/rewindPreview" && body.seq === 3) {
        if (fail) { fail = false; throw Error("offline"); }
        return {
          token: "preview", withdraw: { text: "> 原话\n\n继续", attachments: [] },
          files: { available: true, changes: [{ path: "src/app.ts", action: "restore" }, { path: "new.txt", action: "delete" }], skipped: [] },
        };
      }
      if (method !== "sessions/rewindCommit" || body.token !== "preview") throw Error("wrong commit");
      calls.set(String(body.mode));
      if (delay) await new Promise<void>(resolve => { release = resolve; });
      return { conversation: { rewound: true }, files: { applied: true, skipped: [], failed: [] } };
    },
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  keymap.bind(
    {
      "mod+shift+1": () => {
        fail = true;
      },
      "mod+shift+2": () => {
        delay = true;
      },
      "mod+shift+3": () => {
        session.set("other");
        draft.set("other");
        release();
      },
      "mod+shift+5": () => {
        prompt.inboxId = "";
        prompt.text = message.text;
        pending.set(true);
      },
      "mod+shift+6": () => pending.set(false),
      "mod+shift+4": () => {
        pending.set(true);
        draft.set("现有草稿");
      },
    },
    { when: "always" },
  );
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <ActionWatchers store={store} />
      <If when={visible()}>
        <If
          when={pending()}
          else={
            <UserMessage store={store} item={() => message} compact={windowSize().width < 600} />
          }
        >
          <If
            when={!!prompt.inboxId}
            else={
              <ChatMessage
                store={store}
                row={() => ({ kind: "pending", key: "waiting", stable: false, prompt })}
                compact={windowSize().width < 600}
              />
            }
          >
            <ComposerQueue store={store} />
          </If>
        </If>
      </If>
      <Text>{calls() + "|" + store.draft() + "|" + (store.quotedText() ?? "")}</Text>
      <Text>{notice()}</Text>
    </View>
  );
});
