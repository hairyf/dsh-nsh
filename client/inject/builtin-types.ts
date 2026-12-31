import type { PluginMeta } from "./types";
import type { TranscriptState } from "../shared/contracts/models";

export type BuiltinPolicy = "required" | "managed" | "enabled" | "disabled";
export type PluginRequirement =
  | string
  | { name: string; components?: readonly string[] }
  | Pick<PluginMeta, "packageName" | "hostRowId" | "embeddedIn" | "requiredRows">;
export interface PluginDependencies {
  plugins?: readonly PluginRequirement[];
  services?: readonly string[];
}
export interface BuiltinManifest {
  id: string;
  order: number;
  official?: boolean;
  desktopCommands?: readonly string[];
  packages: readonly PluginMeta[];
  terminalCommands?: readonly {
    name: string;
    label: string;
    descriptionZh: string;
    descriptionEn: string;
    shortcut: readonly [string, string];
    onboarding: readonly [string, string];
    visible(store: { activeSessionId(): string | null; transcript(): TranscriptState }): boolean;
  }[];
}
