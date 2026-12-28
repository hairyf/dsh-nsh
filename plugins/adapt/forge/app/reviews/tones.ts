import { token } from "nsh";
import { colors, type IconName, type Tone } from "../../../../../client/components/gallery-ui";
import type { summaryTone } from "./model";

export function changeTint(state: ReturnType<typeof summaryTone>) {
  switch (state) {
    case "open": return colors.up;
    case "blocked": return colors.warn;
    case "merged": return token("violet");
    case "closed": return colors.danger;
    case "draft": return colors.muted;
  }
}

export function verdictTint(verdict: string | null | undefined, fallback = colors.muted) {
  if (verdict === "approved") return colors.up;
  if (verdict === "changes-requested") return colors.danger;
  return fallback;
}

export function checkGlyph(state: string): { name: IconName; tone: Tone } {
  switch (state) {
    case "success": return { name: "check-circle", tone: "up" };
    case "failure": return { name: "close", tone: "danger" };
    case "pending": return { name: "clock", tone: "warn" };
    default: return { name: "minus", tone: "neutral" };
  }
}
