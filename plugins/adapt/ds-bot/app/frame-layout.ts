// DS-Bot client/frame-layout.js. side-apps.js: built-in details panel.
import { chrome } from "../../../../client/app/config/layout";

export const DETAIL_MIN = 320;
export const MIN_CHAT = 420;
// The host title button, navigation and footer share one axis. Leave 6dp on
// each side of the hit box, then 6dp around the avatar and its badge.
export const RAIL_WIDTH = chrome.sidebar.rail;
export const RAIL_ITEM = RAIL_WIDTH - 2 * 6;
export const RAIL_AVATAR = RAIL_ITEM - 2 * 6;
export const SIDEBAR_MIN = 264;
export const SIDEBAR_MAX = 420;
export const FALLBACK_SIDEBAR_WIDTH = 280;
export function frameLayout({
  viewport,
  sidebarWidth,
  pref,
  drawer = false,
  panel = null,
}: {
  viewport: number;
  sidebarWidth: number;
  pref: "open" | "rail" | "hidden";
  drawer?: boolean;
  panel?: { yielded: boolean } | null;
}) {
  const fits = pref === "open" && viewport >= sidebarWidth + MIN_CHAT;
  let left =
    pref === "hidden" ? "hidden" : fits ? "open" : drawer && pref === "open" ? "drawer" : "rail";
  let occupied = left === "open" ? sidebarWidth : left === "hidden" ? 0 : RAIL_WIDTH;
  let panelState = "none";
  if (panel !== null) {
    const need = DETAIL_MIN + MIN_CHAT;
    if (occupied + need <= viewport) panelState = "shown";
    else if (panel.yielded === true) {
      // A panel the user asks to see takes the column's room: it falls back to
      // the rail, and covers the conversation only when even that is not enough.
      if (left !== "hidden") {
        left = "rail";
        occupied = RAIL_WIDTH;
      }
      panelState = occupied + need <= viewport ? "shown" : "overlay";
    } else panelState = "folded";
  }
  return { left, panel: panelState, column: occupied, room: Math.max(0, viewport - occupied) };
}
