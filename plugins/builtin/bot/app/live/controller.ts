import { AudioPlayer, cleanup, computed, effect, lifecycle, platform, signal } from "nsh";
import { endOfSpeech, lastReply } from "../../shared/live/cascade";
import { realtimeSession } from "../../shared/live/realtime";
import { liveInput, stopSpeech } from "../../shared/live/services";
import {
  appendWords,
  selectedVoice,
  type LiveFrame,
  type VoiceClip,
  type VoiceStatus,
} from "../../shared/live/types";
import type { ChatProps } from "../contracts";
import type { LiveDraft } from "./draft";

type Phase = LiveFrame["phase"] | "ready" | "transcribing";
const emptyWave = Array<number>(80).fill(0);
const pendingStops = new WeakMap<ChatProps["store"], Promise<void>>();

export function liveController(chat: ChatProps, draft: LiveDraft, status: () => VoiceStatus) {
  const { store, t } = chat;
  const input = computed(() => liveInput(store));
  const mic = computed(() => input()?.record(draft));
  const phase = signal<Phase>("ready");
  const muted = signal(false);
  const pressed = signal(false);
  const transcript = signal("");
  const reply = signal("");
  const error = signal("");
  const wave = signal(emptyWave);
  const active = () => phase() !== "ready";
  const standard = () => status().prefs.liveEngine === "cascade";
  const handsFree = () => status().prefs.liveInputMode === "vad";
  const identity = () =>
    JSON.stringify([store.deviceScope(), store.runtime().dshPid, chat.target.id, draft.owner()]);
  const available = () =>
    !chat.readOnly &&
    !!draft.owner() &&
    !chat.suspended?.() &&
    store.engineReady() &&
    lifecycle() !== "background";
  let target = "";
  let ticket = 0;
  let permission = "";
  let remote: ReturnType<typeof realtimeSession> | undefined;
  let relinquish: (() => void) | undefined;
  let player: AudioPlayer | undefined;
  let narration = 0;
  let previous: string | undefined;
  let detect = endOfSpeech();
  let disposed = false;
  const current = (id: number) =>
    !disposed && ticket === id && active() && available() && target === identity();
  const levels = () => (standard() ? (mic()?.levels() ?? emptyWave) : wave());

  function silence() {
    ++narration;
    player?.dispose();
    player = undefined;
  }
  function stop() {
    ++ticket;
    if (permission)
      void store.requestAsync("voice/cancel", { requestId: permission }).catch(() => {});
    permission = "";
    if (remote) {
      const release = remote.stop();
      pendingStops.set(store, release);
      void release.then(() => {
        if (pendingStops.get(store) === release) pendingStops.delete(store);
      });
    }
    remote = undefined;
    relinquish?.();
    relinquish = undefined;
    mic()?.cancel();
    silence();
    muted.set(false);
    pressed.set(false);
    phase.set("ready");
    wave.set(emptyWave);
    transcript.set("");
    reply.set("");
  }
  cleanup(() => {
    disposed = true;
    stop();
  });
  function fail(reason: unknown) {
    stop();
    error.set(reason instanceof Error ? reason.message : String(reason));
  }
  effect(() => {
    if (active() && (!available() || target !== identity() || (standard() && !input()))) {
      const id = ticket;
      queueMicrotask(() => {
        if (ticket === id && !disposed) stop();
      });
    }
  });

  function receive(frame: LiveFrame) {
    phase.set(frame.phase);
    if (frame.transcript !== undefined) transcript.set(frame.transcript);
    if (frame.reply !== undefined) reply.set(frame.reply);
    wave.update((samples) => [...samples.slice(1), Math.max(0, Math.min(1, frame.peak))]);
  }
  function append() {
    if (!current(ticket) || draft.blocked() || !transcript().trim()) return;
    draft.change(appendWords(draft.value(), transcript()));
    transcript.set("");
  }
  async function listen() {
    const recorder = mic();
    if (!recorder || !current(ticket) || muted() || draft.blocked() || recorder.active()) return;
    const id = ticket;
    detect = endOfSpeech();
    phase.set("connecting");
    await recorder.start();
    if (!current(id) || muted()) return;
    if (!handsFree() && !pressed()) {
      recorder.cancel();
      phase.set("idle");
    } else if (recorder.phase() === "recording") phase.set("listening");
    else
      fail(
        t(
          "请检查麦克风权限或语音输入配置。",
          "Check microphone permissions or voice input settings.",
        ),
      );
  }
  async function start() {
    if (disposed || active() || !available() || draft.blocked()) return;
    const id = ++ticket;
    const { prefs, realtime } = status();
    const engine = prefs.liveEngine;
    target = identity();
    error.set("");
    phase.set("connecting");
    const unavailable = t(
      "无法使用麦克风，请检查权限和输入设备。",
      "Check microphone access and the input device.",
    );
    try {
      await pendingStops.get(store);
      if (!current(id)) return;
      stopSpeech(store);
      const hasInput = await store.requestAsync<boolean>("voice/inputAvailable");
      if (!current(id)) return;
      if (!hasInput) {
        if (platform.os !== "android" && platform.os !== "ios") throw Error(unavailable);
        permission = crypto.randomUUID();
        const granted = await store.requestAsync<boolean>("voice/requestInput", {
          requestId: permission,
        });
        if (!current(id)) return;
        permission = "";
        if (!granted) throw Error(unavailable);
      }
      if (engine === "cascade") {
        const service = input();
        await service?.refresh();
        if (!current(id)) return;
        if (!service || !service.ready())
          throw Error(t("请先配置语音输入。", "Set up voice input first."));
        previous = lastReply(draft.page(), draft.owner())?.key;
        if (handsFree()) await listen();
        else phase.set("idle");
        return;
      }
      const provider = realtime[engine];
      if (!provider?.configured)
        throw Error(provider?.reason || t("请检查提供商配置。", "Check provider settings."));
      if (!realtime.wsRelay)
        throw Error(
          t("当前设备无法中继实时语音。", "Live voice relay is unavailable on this device."),
        );
      relinquish = input()?.claim(stop);
      remote = realtimeSession(
        store,
        crypto.randomUUID(),
        (frame) => {
          if (current(id)) receive(frame);
        },
        (reason) => {
          if (current(id)) fail(reason);
        },
      );
      await remote.start({
        sessionId: draft.owner(),
        engine,
        voice: selectedVoice(prefs),
        inputMode: prefs.liveInputMode,
      });
    } catch (e) {
      if (current(id)) fail(e);
    }
  }

  function finish() {
    const recorder = mic();
    if (recorder?.phase() === "recording") void recorder.finish();
  }
  effect(() => {
    if (!standard() || !active() || muted()) return;
    const recorder = mic();
    const id = ticket;
    if (!recorder) return;
    const state = recorder.phase();
    if (state === "recording" && handsFree()) {
      if (detect(recorder.levels().at(-1) ?? 0, Date.now()))
        queueMicrotask(() => {
          if (current(id)) finish();
        });
      return;
    }
    if (phase() !== "transcribing" && phase() !== "listening") return;
    if (state !== "transcribing" && state !== "idle") return;
    queueMicrotask(() => {
      if (
        current(id) &&
        !muted() &&
        recorder.phase() === state &&
        (phase() === "transcribing" || phase() === "listening")
      )
        phase.set(state);
    });
  });

  function interrupt() {
    if (remote) return remote.control("interrupt");
    silence();
    phase.set("idle");
  }
  function mute() {
    if (!current(ticket)) return;
    muted.set(!muted());
    pressed.set(false);
    if (remote) {
      remote.control(muted() ? "mute" : "unmute");
      return;
    }
    if (muted()) {
      mic()?.cancel();
      silence();
      phase.set("muted");
    } else if (handsFree()) void listen();
    else phase.set("idle");
  }
  function hold(down: boolean) {
    if (!current(ticket) || muted() || pressed() === down || handsFree()) return;
    if (down && (draft.blocked() || phase() === "connecting" || phase() === "transcribing")) return;
    pressed.set(down);
    if (remote) {
      remote.control(down ? "press" : "release");
      return;
    }
    if (down) {
      silence();
      void listen();
    } else finish();
  }

  async function read(text: string) {
    const prefs = status().prefs;
    const engine = prefs.ttsEngine;
    if (engine === "system" || !status().tts[engine]?.configured) return;
    silence();
    mic()?.cancel();
    const id = ticket;
    const token = narration;
    const valid = () => current(id) && token === narration;
    phase.set("thinking");
    try {
      const clip = await chat.api.call<VoiceClip>("voice-synthesize", {
        text,
        engine,
        voice: prefs.ttsVoice,
        rate: prefs.ttsRate,
      });
      if (!valid()) return;
      if (!clip?.audioBase64 || !["audio/wav", "audio/mpeg"].includes(clip.mediaType))
        throw Error(t("未收到语音。", "No audio received."));
      const audio = new AudioPlayer("data:" + clip.mediaType + ";base64," + clip.audioBase64);
      player = audio;
      const done = () => {
        if (!valid()) return;
        interrupt();
        if (handsFree() && !muted() && !draft.blocked() && !draft.value()) void listen();
      };
      audio.on("end", done);
      audio.on("error", () => {
        if (valid()) fail(t("无法播放语音。", "Voice playback failed."));
      });
      await audio.play();
      if (valid()) phase.set("speaking");
    } catch (e) {
      if (valid()) fail(e);
    }
  }
  effect(() => {
    if (!standard() || !active() || !current(ticket)) return;
    const page = draft.page();
    const next = lastReply(page, draft.owner());
    if (!next || previous === next.key) return;
    previous = next.key;
    const id = ticket;
    queueMicrotask(() => {
      if (
        current(id) &&
        !muted() &&
        phase() === "idle" &&
        !draft.value() &&
        !draft.blocked() &&
        previous === next.key
      )
        void read(next.text);
    });
  });

  return {
    phase,
    muted,
    pressed,
    active,
    levels,
    transcript,
    reply,
    error,
    standard,
    handsFree,
    start,
    stop,
    listen,
    finish,
    interrupt,
    mute,
    hold,
    append,
  };
}
