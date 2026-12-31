import type { ComposerEditor } from "../../../../client/inject/actions";
import { speech, speechOwner } from "./speech-state";
import { cleanup, effect, lifecycle, signal, Sound } from "nsh";
import { Speech, type SpeechSession } from "nsh-extra";
import type { DshStore } from "../../../../client/shared/app-store";
import type { TranscriptItem } from "../../../../client/shared/domain-types";
import type { ReadingPlan } from "./contracts";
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

export function dictation(store: DshStore, editor: ComposerEditor, supported: () => boolean) {
  const phase = signal<"idle" | "starting" | "listening" | "finishing">("idle");
  const preview = signal("");
  const active = () => phase() !== "idle";
  const zh = () => store.settings().lang === "zh-CN";
  const label = () => phase() === "idle" ? (zh() ? "系统听写（可能联网）" : "System dictation (may use network)")
    : phase() === "listening" ? (zh() ? "结束听写" : "Finish dictation") : (zh() ? "取消听写" : "Cancel dictation");
  let session: SpeechSession | undefined;
  const enabled = () => supported() && speech(store).dictationOwner();
  const owner = () => JSON.stringify([enabled(), editor.owner()]);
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
  const invalid = () => lifecycle() !== "active" || editor.blocked() || owner() !== sid;
  effect(() => {
    if (!active() || !invalid()) return;
    const current = session;
    queueMicrotask(() => {
      if (session === current) cancel();
    });
  });
  function fail(code: string) {
    const message =
      code === "not-allowed"
        ? zh()
          ? "请在系统设置中允许麦克风和语音识别。"
          : "Allow microphone and speech recognition in system settings."
        : code === "unavailable"
          ? zh()
            ? "系统听写暂不可用，请重新检测。"
            : "System dictation is unavailable. Check again."
          : code === "audio-capture"
            ? zh()
              ? "请检查麦克风连接和使用权限。"
              : "Check microphone access and connection."
            : code === "no-speech"
              ? zh()
                ? "未听到语音。"
                : "No speech detected."
              : zh()
                ? `听写失败：${code}`
                : `Dictation failed: ${code}`;
    store.showNotice(zh() ? "听写" : "Dictation", message, "warning");
  }
  function toggle() {
    if (session && phase() === "listening") {
      phase.set("finishing");
      session.stop();
      return;
    }
    if (active()) return cancel();
    if (!enabled() || editor.blocked() || lifecycle() !== "active") return;
    stopVoice();
    sid = owner();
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
        else if (text) appendTranscript(editor, text);
      });
    } catch (error) {
      cancel();
      fail((error as { code?: string })?.code === "ERR_ACCESS_DENIED" ? "not-allowed" : "failed");
    }
  }
  return { enabled, label, toggle, active, preview, cancel, phase };
}

export function readReply(store: DshStore, item: () => TranscriptItem) {
  const zh = () => store.settings().lang === "zh-CN";
  const audio = speech(store);
  const eligible = () => !store.sending() && audio.canPlay() && store.transcript().backend === "dsh" && !!store.transcript().sessionId &&
    item().role === "assistant" && !item().streaming && !!item().feedbackMessageId && /[\p{L}\p{N}]/u.test(item().text.replace(/```[\s\S]*?```/g, ""));
  const playing = signal(false);
  let mine: ReturnType<typeof reading> | undefined;
  let owner = "";
  let message = "";
  const active = () => speaker() !== null && speaker() === mine;
  const label = () => active() ? (zh() ? "停止朗读" : "Stop reading") : (zh() ? "朗读" : "Read aloud");
  cleanup(() => { if (active()) stopVoice(); });
  effect(() => {
    if (active() && (lifecycle() === "background" || store.sending() || !eligible() ||
      owner !== speechOwner(store) + store.transcript().sessionId || message !== item().feedbackMessageId)) stopVoice();
  });
  function toggle() {
    const wasActive = active();
    stopVoice();
    if (wasActive || !eligible() || store.sending()) return;
    owner = speechOwner(store) + store.transcript().sessionId;
    message = item().feedbackMessageId!;
    const target = { sessionId: store.transcript().sessionId, messageId: message };
    let requestId: string | undefined;
    const current = reading({
      playing: value => playing.set(value),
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
        zh() ? "朗读中断，再次点击朗读按钮可继续" : "Reading was interrupted. Select Read aloud again to continue", "warning");
    }).finally(() => { if (speaker() === current) speaker.set(null); });
  }
  return { eligible, active, toggle, label, loading: () => active() && !playing() };
}

export function audition(store: DshStore) {
  const playing = signal(false);
  let voiceName = "";
  let own: ReturnType<typeof reading> | undefined;
  const current = () => speaker() === own ? voiceName : "";
  const stop = () => { if (own && speaker() === own) stopVoice(); };
  let target = "";
  cleanup(stop);
  effect(() => {
    if (current() && (speechOwner(store) !== target || !speech(store).canPlay())) stop();
  });
  function toggle(voice: string) {
    const active = current() === voice;
    stopVoice();
    const facts = speech(store).status()?.synthesis;
    if (active || !facts?.voices.includes(voice) || !speech(store).canPlay()) return;
    const requestId = crypto.randomUUID(), zh = store.settings().lang === "zh-CN";
    const player = reading({
      playing: value => playing.set(value),
      available: () => Sound.available(), load: b => Sound.load(b),
      plan: async () => ({sampleRate:facts.sampleRate, voice, seq:0, segments:[{start:0,end:1}]}),
      fetch: () => store.requestAsync<string[]>("voice/sample", {requestId,voice,language:zh?"zh":"en"}),
      cancel: () => { void store.requestAsync("voice/stop",{requestId}).catch(()=>{}); },
    });
    target = speechOwner(store); voiceName = voice; own = player; speaker.set(player);
    void player.run().catch(()=>{
      if (speaker() === player) store.showNotice(zh?"试听失败":"Preview failed",zh?"无法播放试听音频，请重试。":"Could not play the sample. Try again.","warning");
    }).finally(()=>{ if(speaker()===player) speaker.set(null); });
  }
  return { current, toggle, stop, loading: () => !!current() && !playing() };
}

function appendTranscript(editor: ComposerEditor, text: string) {
  const draft = editor.value();
  editor.change(draft + (draft && !/\s$/.test(draft) ? " " : "") + text);
}

export function inputService(store: DshStore) {
  const input = speech(store);
  return {
    ready: input.ready,
    provider: input.provider,
    refresh: input.refreshInput,
    stop: stopVoice,
    claim(cancel: () => void) {
      stopVoice();
      cancelMic = cancel;
      return () => {
        if (cancelMic === cancel) cancelMic = undefined;
      };
    },
    record: (editor: ComposerEditor) => recording(store, editor),
  };
}

export function recording(store: DshStore, editor: ComposerEditor) {
  const audio = speech(store);
  const phase = signal<"idle" | "starting" | "recording" | "transcribing">("idle");

  const levels = signal<number[]>(Array(80).fill(0));
  const active = () => phase() !== "idle";
  const eligible = () => audio.input() && audio.ready() && !editor.blocked();
  const owner = () =>
    JSON.stringify([
      audio.inputOwner(),
      audio.provider()?.id,
      audio.provider()?.location,
      audio.language(),
      editor.owner(),
    ]);
  let requestId = "",
    target = "",
    timer: number;
  function abort(id: string) {
    void store.requestAsync("voice/cancel", { requestId: id }).catch(() => {});
  }
  function cancel() {
    if (requestId) abort(requestId);
    requestId = "";
    clearTimeout(timer);
    if (cancelMic === cancel) cancelMic = undefined;
    phase.set("idle"); levels.set(Array(80).fill(0));
  }
  cleanup(cancel);
  const invalid = () => owner() !== target || lifecycle() !== "active" || !eligible();
  effect(() => {
    if (!active() || !invalid()) return;
    const id = requestId;
    queueMicrotask(() => { if (id === requestId) cancel(); });
  });
  function failed(id:string) {
    if (id !== requestId) return;
    const transcribing=phase()==="transcribing";
    cancel();
    if (invalid()) return;
    void audio.refreshInput();
    const zh=store.settings().lang==="zh-CN";
    store.showNotice(zh?"语音输入":"Voice input", transcribing ? (zh?"转写失败，请重新录音":"Transcription failed. Record again.") : (zh?"请检查麦克风权限":"Check microphone access."),"warning");
  }
  async function finish() {
    if(phase()!=="recording" || invalid()) return;
    clearTimeout(timer);
    const id = requestId;
    phase.set("transcribing");
    try {
      const result=await store.requestAsync<{text:string}>("voice/finish",{requestId:id});
      if(id!==requestId || invalid()) return;
      const text=result.text.trim();
      if(!text) return failed(id);
      requestId=""; cancel();
      appendTranscript(editor, text);
    } catch { failed(id); }
  }
  async function meter(id:string) {
    try {
      const value=await store.requestAsync<{peak:number;full:boolean}>("voice/level",{requestId:id});
      if (id!==requestId || phase()!=="recording") return;
      levels.update(samples => [...samples.slice(1), value.peak]);
      if(value.full) { void finish(); return; }
      timer=setTimeout(()=>void meter(id),50);
    } catch { if(phase()==="recording") failed(id); }
  }
  async function start() {
    const catalog = audio.catalog(),
      provider = audio.provider();
    if (!catalog || !provider || active() || !eligible() || lifecycle() !== "active") return;
    stopVoice();
    target=owner();
    const id=requestId=crypto.randomUUID();
    cancelMic=cancel;
    phase.set("starting");
    const providerId=catalog.selection.providerId, language=audio.language();
    try {
      const started = await store.requestAsync<boolean>("voice/start", {
        requestId: id,
        providerId,
        location: provider.location,
        language,
        maxAudioBytes: catalog.maxAudioBytes,
        maxDurationSeconds: catalog.maxDurationSeconds,
      });
      if (id !== requestId || invalid()) return abort(id);
      if (started !== true) return failed(id);
      phase.set("recording");
      void meter(id);
    } catch { failed(id); }
  }
  return { active, eligible, levels, phase, start, cancel, finish };
}
