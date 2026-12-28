import { platform } from "nsh";
import { viewport } from "../../components/native/zoom";
import { chrome } from "../config/layout";

export function compactWindow() {
  const { width, height } = viewport();
  return !platform.desktop || width < chrome.wideWindow.width || height < chrome.wideWindow.height;
}

export function sidebarWidth(width: number, viewport: number) {
  return Math.max(chrome.sidebar.min, Math.min(width, chrome.sidebar.max, viewport - 400));
}

export function searchWidth(viewport: number) {
  const { min, max, ratio } = chrome.search;
  return Math.max(min, Math.min(max, Math.round(viewport * ratio)));
}
