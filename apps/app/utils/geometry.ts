import { chrome } from "../config/layout";

export function sidebarWidth(width: number, viewport: number) {
  return Math.max(chrome.sidebar.min, Math.min(width, chrome.sidebar.max, viewport - 400));
}

export function searchWidth(viewport: number) {
  const { min, max, ratio } = chrome.search;
  return Math.max(min, Math.min(max, Math.round(viewport * ratio)));
}
