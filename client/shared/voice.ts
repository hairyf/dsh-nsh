import { cleanup, effect, lifecycle, signal, Sound } from "nsh";
import { Speech, type SpeechSession } from "nsh-extra";
import type { DshStore } from "./app-store";
import type { TranscriptItem } from "./domain-types";
import type { ReadingPlan } from "./contracts/voice";
import { utterance } from "./voice-media";
import { reading } from "./voice-reader";

// One microphone and one speaker. Never feed a reading into dictation.
const speaker = signal<ReturnType<typeof reading> | null>(null);
let cancelMic: (() => void) | undefined;
export function stopVoice() {
  cancelMic?.();
  const current = speaker();
  speaker.set(null);
  current?.stop();
}

export function dictation(store: DshStore, blocked: () => boolean, insert: (text: string) => void) {
  const phase = signal<"idle" | "starting" | "listening" | "finishing">("idle");
  const preview = signal("");
  const active = () => phase() !== "idle";
  const zh = () => store.settings().lang === "zh-CN";
  const label = () => phase() === "idle" ? (zh() ? "系统听写（可能联网）" : "System dictation (may use network)")
    : phase() === "listening" ? (zh() ? "结束听写" : "Finish dictation") : (zh() ? "取消听写" : "Cancel dictation");
  let session: SpeechSession | undefined;
  let sid = "";
  const cancel = () => {
    const previous = session;
    session = undefined;
    if (cancelMic === cancel) cancelMic = undefined;
    phase.set("idle");
    preview.set("");
    previous?.abort();
  };
  cleanup(cancel);
  const invalid = () => lifecycle() === "background" || blocked() || store.transcript().sessionId !== sid;
  effect(() => { if (active() && invalid()) cancel(); });
  function fail(code: string) {
    const message = code === "not-allowed" ? (zh() ? "请在系统设置中允许麦克风和语音识别。" : "Allow microphone and speech recognition in system settings.")
      : code === "unavailable" ? (zh() ? "当前平台不支持系统听写。" : "System dictation is unavailable here.")
      : code === "no-speech" ? (zh() ? "未听到语音。" : "No speech detected.")
      : (zh() ? `听写失败：${code}` : `Dictation failed: ${code}`);
    store.showNotice(zh() ? "听写" : "Dictation", message, "warning");
  }
  function toggle() {
    if (session && phase() === "listening") {
      phase.set("finishing");
      session.stop();
      return;
    }
    if (active()) return cancel();
    if (blocked() || lifecycle() !== "active") return;
    stopVoice();
    sid = store.transcript().sessionId;
    try {
      // Direct user gesture only. The OS owns the microphone and permissions.
      const current = Speech.start({ lang: zh() ? "zh-CN" : "en-US", interim: true });
      session = current;
      cancelMic = cancel;
      phase.set("starting");
      const words = utterance();
      current.on("start", () => { if (session === current) phase.set("listening"); });
      current.on("result", ({ text, isFinal }) => {
        if (session !== current) return;
        words.result(text, isFinal);
        preview.set(text);
      });
      current.on("end", ({ error }) => {
        if (session !== current) return;
        session = undefined;
        cancel();
        if (invalid()) return;
        const text = words.end(!error);
        if (error) fail(error);
        else if (text) insert(text);
      });
    } catch (error) {
      cancel();
      fail((error as { code?: string }).code === "ERR_ACCESS_DENIED" ? "not-allowed" : "unavailable");
    }
  }
  return { label, toggle, active, preview, cancel, phase };
}

export function readReply(store: DshStore, item: () => TranscriptItem) {
  const zh = () => store.settings().lang === "zh-CN";
  const eligible = () => store.transcript().backend === "dsh" && !!store.transcript().sessionId &&
    item().role === "assistant" && !item().streaming && !!item().feedbackMessageId && !!item().text.trim();
  let mine: ReturnType<typeof reading> | undefined;
  let owner = "";
  let message = "";
  const active = () => speaker() !== null && speaker() === mine;
  const label = () => active() ? (zh() ? "停止朗读" : "Stop reading") : (zh() ? "朗读回复" : "Read aloud");
  cleanup(() => { if (active()) stopVoice(); });
  effect(() => {
    if (active() && (lifecycle() === "background" || store.sending() || !eligible() ||
      owner !== store.transcript().sessionId || message !== item().feedbackMessageId)) stopVoice();
  });
  function toggle() {
    const wasActive = active();
    stopVoice();
    if (wasActive || !eligible() || store.sending()) return;
    owner = store.transcript().sessionId;
    message = item().feedbackMessageId!;
    const target = { sessionId: owner, messageId: message };
    let requestId: string | undefined;
    const current = reading({
      available: () => Sound.available(),
      load: bytes => Sound.load(bytes),
      plan: () => store.requestAsync<ReadingPlan>("voice/plan", target),
      async fetch({ start, end }, { seq, voice }) {
        requestId = crypto.randomUUID();
        try {
          return await store.requestAsync<string[]>("voice/segment", { ...target, start, end, seq, voice, requestId });
        } finally { requestId = undefined; }
      },
      cancel() {
        if (requestId) void store.requestAsync("voice/stop", { requestId }).catch(() => {});
      },
    });
    mine = current;
    speaker.set(current);
    void current.run().catch(() => {
      if (speaker() === current) store.showNotice(zh() ? "朗读失败" : "Read aloud failed",
        zh() ? "请检查音频输出、朗读插件和账号权限。" : "Check audio output, the read-aloud plugin and account access.", "warning");
    }).finally(() => { if (speaker() === current) speaker.set(null); });
  }
  return { eligible, active, toggle, label };
}
