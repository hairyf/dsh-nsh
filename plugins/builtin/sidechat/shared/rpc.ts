import type { SessionSummary, TranscriptState } from "../../../../client/shared/contracts/models";

export type SideActivity = Pick<SessionSummary, "id" | "title" | "state" | "updatedAt"> & {
  parentSessionId: string;
  origin: "side";
  startSeq: number | null;
};

declare module "../../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "btw/list": [{ sessionId: string }, { sessions: SideActivity[] }];
    "btw/ask": [{ sessionId: string } & { question: string; threadId?: string; selection?: { provider: string; model: string; reasoningEffort?: string } }, { threadId: string; requestId?: string; startSeq: number; transcript: TranscriptState }];
    "btw/status": [Record<string, never>, { installed: boolean; enabled: boolean; canInstall: boolean }];
    "btw/install": [Record<string, never>, { ok: true; profile: string; restartRequired: boolean }];
    "btw/close": [{ sessionId: string } & { threadId: string }, { ok: true }];
  }
}
