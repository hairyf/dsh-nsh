import type { TranscriptState } from "../../../client/shared/contracts/models";

declare module "../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "btw/ask": [{ sessionId: string } & { question: string; threadId?: string; selection?: { provider: string; model: string; reasoningEffort?: string } }, { threadId: string; requestId?: string; startSeq: number; transcript: TranscriptState }];
    "btw/status": [Record<string, never>, { installed: boolean; enabled: boolean; canInstall: boolean }];
    "btw/install": [Record<string, never>, { ok: true; profile: string; restartRequired: boolean }];
    "btw/close": [{ sessionId: string } & { threadId: string }, { ok: true }];
  }
}
