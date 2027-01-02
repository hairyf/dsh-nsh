import { platform } from "nsh";
import { viewport } from "../../components/native/zoom";
import { chrome } from "../config/layout";

export function compactWindow() {
  const { width, height } = viewport();
  return !platform.desktop || width < chrome.wideWindow.width || height < chrome.wideWindow.height;
}

export function sidebarWidth(width: number, viewport: number, min: number = chrome.sidebar.min) {
  return Math.max(min, Math.min(width, chrome.sidebar.max, viewport - 400));
}
