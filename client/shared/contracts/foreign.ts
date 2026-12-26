import type {} from "./rpc";

export interface ForeignRow {
  key: string;
  revision: string;
  title: string;
  cwd: string;
  updatedAt: number;
  present: boolean;
}
export interface ForeignListing { rows: ForeignRow[]; skipped: number; truncated: boolean }
export type ForeignSelection = { source: string; key: string; revision: string; confirmed: true };

declare module "./rpc" {
  interface RpcMap {
    "foreign/sources": [Record<string, never>, string[]];
    "foreign/list": [{ source: string }, ForeignListing];
    "foreign/import": [ForeignSelection, { sessionId: string }];
  }
}

