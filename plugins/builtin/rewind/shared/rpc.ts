export {};

type RewindSkip = { path: string; reason: string };
type RewindPreview = {
  token: string;
  withdraw: { text: string; attachments: unknown[] };
  files:
    | { available: false; reason: string }
    | {
        available: true;
        changes: { path: string; action: "restore" | "delete" }[];
        skipped: RewindSkip[];
      };
};
type RewindOutcome = {
  conversation: { rewound: true };
  files?: { applied: false } | { applied: true; skipped: RewindSkip[]; failed: { path: string }[] };
};

declare module "../../../../client/shared/contracts/rpc" {
  interface RpcMap {
    "sessions/rewindAvailable": [Record<string, never>, boolean];
    "sessions/retractSteering": [{ sessionId: string; id: string }, { complete: boolean }];
    "sessions/rewindPreview": [{ sessionId: string; seq: number }, RewindPreview];
    "sessions/rewindCommit": [
      { sessionId: string; token: string; mode: "conversation" | "both" },
      RewindOutcome,
    ];
  }
}
