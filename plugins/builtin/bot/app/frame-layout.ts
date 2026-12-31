import { chrome } from "../../../../client/app/config/layout";

// The host title button, navigation and footer share one axis. Leave 6dp on
// each side of the hit box, then 6dp around the avatar and its badge.
export const RAIL_ITEM = chrome.sidebar.rail - 2 * 6;
export const RAIL_AVATAR = RAIL_ITEM - 2 * 6;
