import type {} from "./rpc";
export type ReadingTarget = { sessionId: string; messageId: string };
export type Segment = { start: number; end: number };
export type ReadingPlan = { sampleRate: number; voice: string; seq: number; segments: Segment[] };

declare module "./rpc" {
  interface RpcMap {
    "voice/plan": [ReadingTarget, ReadingPlan];
    "voice/segment": [ReadingTarget & Segment & { seq: number; voice: string; requestId: string }, string[]];
    "voice/stop": [{ requestId: string }, boolean];
  }
}
