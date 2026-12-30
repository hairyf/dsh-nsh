import type { TerminalCommand } from "../../plugins/registry/terminal";
export type * from "./contracts/models";
export type * from "./contracts/rpc";

// Local UI state, never serialized as a server action or event.
export type OverlayKind =
  | null
  | "workspace-import"
  | "config-import" | "hosted-share"
  | `plugin:${string}` | "model" | "effort" | "permission" | "preset" | "plan"
  | "skills" | "mcp" | "plugin" | "migrate" | "workspace" | "panel"
  | "lang"
  | TerminalCommand
  | "help"
  | "tips"
  | "doctor"
  | "share"
  | "provider";
