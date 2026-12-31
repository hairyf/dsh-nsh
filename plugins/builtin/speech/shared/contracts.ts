import type {} from "../../../../client/shared/contracts/rpc";
export type ReadingTarget = { sessionId: string; messageId: string };
export type Segment = { start: number; end: number };
export type ReadingPlan = { sampleRate: number; voice: string; seq: number; segments: Segment[] };

declare module "../../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "voice/status": [{}, SpeechStatus];
    "voice/configure": [{ voice: string }, void];
    "voice/sample": [{ voice: string; language: string; requestId: string }, string[]];
    "voice/catalog": [{}, SpeechCatalog];
    "voice/select": [{ language?: string; providerId?: string }, void];
    "voice/prepare": [{ providerId: string; options?: { downloadSource: string } }, void];
    "voice/cancelPreparation": [{ providerId: string }, void];
    "voice/inputAvailable": [{}, boolean];
    "voice/requestInput": [{ requestId: string }, boolean];
    "voice/start": [
      {
        providerId: string;
        location: "host-local" | "cloud";
        language: string;
        requestId: string;
        maxAudioBytes: number;
        maxDurationSeconds: number;
      },
      boolean,
    ];
    "voice/level": [{ requestId: string }, { peak: number; full: boolean }];
    "voice/cancel": [{ requestId: string }, void];
    "voice/finish": [{ requestId: string }, { text: string }];
    "voice/plan": [ReadingTarget, ReadingPlan];
    "voice/segment": [
      ReadingTarget & Segment & { seq: number; voice: string; requestId: string },
      string[],
    ];
    "voice/stop": [{ requestId: string }, boolean];
  }
}
export type SpeechStatus = {
  state: "ready" | "sign-in-required" | "unavailable";
  synthesis?: { voice: string; voices: string[]; sampleRate: number };
};
export type SpeechCatalog = {
  providers: {
    id: string;
    name: string;
    location: "host-local" | "cloud";
    languages: string[];
    downloadSources?: string[];
    setupEstimate?: {
      recommendedDiskBytes: number;
      expectedMemoryBytes: number;
      minimumMinutes: number;
      maximumMinutes: number;
    };
    preparation: {
      steps?: { kind: string; status: string; startedAt?: number }[];
      resource?: string;
      startedAt?: number;
      download?: {
        source: string;
        code?: string;
        reason: string;
        resource: string;
        status?: number;
      };
      phase: string;
      reason?: string;
      message?: string;
      completedBytes?: number;
      totalBytes?: number;
    };
  }[];
  selection: { mode: "auto" | "explicit"; providerId: string; language: string };
  maxAudioBytes: number;
  maxDurationSeconds: number;
};

declare module "../../../../client/shared/contracts/models" {
  interface AppSettings {
    voiceProvider: string;
    ttsEnabled: boolean;
  }
}
