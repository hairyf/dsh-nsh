import { Clipboard, platform } from "nsh";
import type { DshStore } from "../../shared/app-store";

export async function writeClipboard(store: DshStore, text: string) {
  if (platform.idiom === "terminal") {
    // Finish the local write before the next keystroke can trigger a paste.
    try {
      if (store.request<boolean>("clipboard/writeText", { text }) === true) return "written";
    } catch {
      // A remote terminal or older backend still has NSH's OSC 52 route.
    }
  }
  return Clipboard.writeText(text);
}
