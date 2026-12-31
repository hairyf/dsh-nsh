// DS Bot a6b1ddc, shared/voice-prefs.js and host/live-realtime.js, Apache-2.0.
// Copyright 2026 Fei2411 and the DS Bot contributors.
import type { RpcParams, RpcResult } from "../../../../../client/shared/contracts/rpc";
import type {} from "./contracts";

export type Engine = "cascade" | "openai" | "gemini";
export type Mode = "vad" | "ptt";
export type TtsEngine = "deepseek" | "openai" | "system";
export type VoicePrefs = {
  liveEngine: Engine;
  liveInputMode: Mode;
  openaiRealtimeVoice: string;
  geminiRealtimeVoice: string;
  ttsEngine: TtsEngine;
  ttsVoice: string;
  ttsRate: number;
};
export type VoiceProvider = {
  configured: boolean;
  voices: string[];
  reason?: string;
  model?: string;
};
export type VoiceStatus = {
  prefs: VoicePrefs;
  realtime: { wsRelay: boolean; openai: VoiceProvider; gemini: VoiceProvider };
  tts: { openai: VoiceProvider; deepseek: VoiceProvider };
};
export type LiveFrame = RpcResult<"voice/livePoll">;
export type LiveControl = RpcParams<"voice/liveControl">["action"];
export type LiveStart = Omit<RpcParams<"voice/liveStart">, "requestId">;
export type VoiceClip = { mediaType: "audio/mpeg" | "audio/wav"; audioBase64: string };
export const inputBundle = "@deepseek-ai/dsh-experimental-voice-input-bundle";

export function selectedVoice(prefs: VoicePrefs) {
  if (prefs.liveEngine === "cascade") return prefs.ttsVoice;
  return prefs.liveEngine === "openai" ? prefs.openaiRealtimeVoice : prefs.geminiRealtimeVoice;
}

export function voiceProvider(status: VoiceStatus) {
  const { liveEngine, ttsEngine } = status.prefs;
  if (liveEngine !== "cascade") return status.realtime[liveEngine];
  if (ttsEngine !== "system") return status.tts[ttsEngine];
}

export function appendWords(previous: string, words: string) {
  if (!words.trim()) return previous;
  return previous + (previous && !/\s$/.test(previous) ? " " : "") + words.trim();
}
