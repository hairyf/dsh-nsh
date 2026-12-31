import { expect, test } from "bun:test";
import { endOfSpeech, lastReply } from "../../shared/live/cascade";
import { realtimeSession } from "../../shared/live/realtime";
import {
  appendWords,
  selectedVoice,
  voiceProvider,
  type VoiceStatus,
  type LiveFrame,
  type LiveStart,
} from "../../shared/live/types";
import type { Page } from "../../shared/api";

const config: LiveStart = {
  sessionId: "first",
  engine: "gemini",
  inputMode: "ptt",
  voice: "Aoede",
};
const provider = { configured: true, voices: ["Aoede"] };
const status: VoiceStatus = {
  prefs: {
    liveEngine: "openai",
    liveInputMode: "vad",
    ttsEngine: "system",
    ttsVoice: "soft",
    ttsRate: 1,
    openaiRealtimeVoice: "verse",
    geminiRealtimeVoice: "Aoede",
  },
  realtime: { wsRelay: true, openai: { configured: false, voices: ["verse"] }, gemini: provider },
  tts: { openai: provider, deepseek: provider },
};
test("Engine selection never substitutes a different provider for an unavailable one", () => {
  expect(selectedVoice(status.prefs)).toBe("verse");
  expect(voiceProvider(status)?.configured).toBe(false);
  const gemini = { ...status.prefs, liveEngine: "gemini" as const };
  expect(selectedVoice(gemini)).toBe("Aoede");
  expect(voiceProvider({ ...status, prefs: gemini })).toBe(provider);
  const standard = { ...status.prefs, liveEngine: "cascade" as const };
  expect(voiceProvider({ ...status, prefs: standard })).toBeUndefined();
  expect(voiceProvider({ ...status, prefs: { ...standard, ttsEngine: "deepseek" } })).toBe(
    provider,
  );
});
test("Manual captions preserve the current draft and avoid trailing whitespace", () => {
  expect(appendWords("hello", " world ")).toBe("hello world");
  expect(appendWords("a\n", "b")).toBe("a\nb");
  expect(appendWords("a", "  ")).toBe("a");
});
test("Hands-free requires sustained input followed by silence", () => {
  const sample = endOfSpeech();
  expect(sample(0, 100)).toBe(false);
  expect(sample(0.6, 600)).toBe(false);
  expect(sample(0, 1600)).toBe(false);
  for (const time of [1800, 1850, 1900]) expect(sample(0.3, time)).toBe(false);
  expect(sample(0.001, 2550)).toBe(false);
  expect(sample(0.001, 2800)).toBe(true);
});
test("Cascade reads only completed bot replies from the original conversation", () => {
  const page: Page = {
    sessionId: "first",
    items: [{ kind: "bot", messageId: "one", text: "hello" }],
  };
  expect(lastReply(page, "second")).toBeUndefined();
  expect(lastReply({ ...page, running: true }, "first")).toBeUndefined();
  expect(lastReply(page, "first")).toEqual({ key: "one", text: "hello" });
  page.items.push({ kind: "user", text: "wait" });
  expect(lastReply(page, "first")).toBeUndefined();
  page.items.push({ kind: "bot", live: true, text: "partial" });
  expect(lastReply(page, "first")).toBeUndefined();
});
function session(request: (method: string, params: { action?: string }) => Promise<unknown>) {
  const errors: unknown[] = [],
    updates: LiveFrame[] = [];
  const store = { requestAsync: request } as Parameters<typeof realtimeSession>[0];
  const call = realtimeSession(
    store,
    "id",
    (v) => updates.push(v),
    (reason) => errors.push(reason),
  );
  return { errors, updates, ...call };
}
test("Hangup discards pending captions and cancels polling only once", async () => {
  let stops = 0;
  const pending = Promise.withResolvers<LiveFrame>();
  const call = session(async (method) => {
    if (method === "voice/livePoll") return pending.promise;
    if (method === "voice/liveStop") stops++;
    return true;
  });
  await call.start(config);
  await call.stop();
  pending.resolve({ phase: "listening", peak: 0.4, transcript: "late" });
  await call.stop();
  expect(stops).toBe(1);
  expect(call.updates).toEqual([]);
  expect(call.errors).toEqual([]);
});
test("Push-to-talk release is serialized behind a delayed press", async () => {
  const sent: string[] = [];
  const press = Promise.withResolvers<boolean>(),
    done = Promise.withResolvers<void>();
  const call = session(async (method, p) => {
    if (method === "voice/liveControl" && p.action) {
      sent.push(p.action);
      if (p.action === "press") return press.promise;
      done.resolve();
    }
    return true;
  });
  await call.start(config);
  call.control("press");
  call.control("release");
  await Promise.resolve();
  expect(sent).toEqual(["press"]);
  press.resolve(true);
  await done.promise;
  await call.stop();
  expect(sent).toEqual(["press", "release"]);
});
test("Failed live connections release the microphone and never poll", async () => {
  const calls: string[] = [];
  const call = session(async (method) => {
    calls.push(method);
    return false;
  });
  await call.start(config);
  expect(call.errors).toHaveLength(1);
  expect(calls).toEqual(["voice/liveStart", "voice/liveStop"]);
});
