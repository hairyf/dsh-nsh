import type {} from "./rpc";

export interface ConfigChange {
  id: string;
  kind: "setting" | "channel";
  label: string;
  before: string | boolean | null;
  after: string | boolean;
}
export interface ConfigPreview {
  revision: string;
  changes: ConfigChange[];
  skipped: number;
  unchanged: number;
}
export interface ConfigApplied { applied: number; backup: string; undo: string }

declare module "./rpc" {
  interface RpcMap {
    "share/configPreview": [{ code: string }, ConfigPreview];
    "share/configUndo": [{ token: string; confirmed: true }, { ok: true }];
    "share/configApply": [{ code: string; revision: string; selected: string[] }, ConfigApplied];
  }
}
