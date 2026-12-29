// DS-Bot client/frame-layout.js. side-apps.js: built-in details panel.
import { chrome } from "../../../../client/app/config/layout";
import { chatReserve, minDetailWidth } from "../../../../client/app/shell/detail-geometry";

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
  details,
}: {
  viewport: number;
  sidebarWidth: number;
  pref: "open" | "rail" | "hidden";
  details: boolean;
}) {
  if (pref === "hidden") return { left: "hidden", column: 0 };
  // A user-opened inspector can temporarily yield the expanded sidebar to a rail.
  const required = details ? minDetailWidth + chatReserve : MIN_CHAT;
  if (pref === "rail" || viewport < sidebarWidth + required) {
    return { left: "rail", column: RAIL_WIDTH };
  }
  return { left: "open", column: sidebarWidth };
}
