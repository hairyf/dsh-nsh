import type {} from "../../../../../client/shared/contracts/rpc";

export type LiveVoiceState = {
  peak: number;
  phase: "connecting" | "listening" | "speaking" | "thinking" | "muted" | "idle";
  transcript?: string;
  reply?: string;
};

declare module "../../../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "voice/liveStart": [
      {
        requestId: string;
        sessionId: string;
        engine: "openai" | "gemini";
        voice: string;
        inputMode: "ptt" | "vad";
      },
      boolean,
    ];
    "voice/livePoll": [{ requestId: string }, LiveVoiceState];
    "voice/liveControl": [
      { requestId: string; action: "mute" | "unmute" | "press" | "release" | "interrupt" },
      boolean,
    ];
    "voice/liveStop": [{ requestId: string }, void];
  }
}
