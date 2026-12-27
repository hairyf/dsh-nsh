import { platform } from "nsh";
import type { PluginMeta } from "./types";

// The local UI platform is independent of the connected device and window size.
export function supportsPluginUI(meta: PluginMeta): boolean {
  return !meta.desktopOnly || platform.desktop || platform.idiom === "terminal";
}
