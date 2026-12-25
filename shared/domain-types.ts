export type * from "./contracts/models";
export type * from "./contracts/rpc";

// Local UI state, never serialized as a server action or event.
export type OverlayKind =
  | null
  | "model" | "effort" | "permission" | "preset" | "plan"
  | "skills" | "mcp" | "plugin" | "migrate" | "workspace" | "panel"
  | "lang" | "rewind" | "help" | "tips" | "doctor" | "share" | "provider";
