import { chrome } from "../config/layout";

type DetailArea = {
  width: number;
  height: number;
  inner: number;
  sidebar: number;
  desktop: boolean;
};

export const minDetailWidth = 300;
// 320 for the chat plus the two panel dividers and their rounding allowance.
export const chatReserve = 332;

export function detailGeometry({ width, height, inner, sidebar, desktop }: DetailArea) {
  // Rotation must not replace a mobile workspace or force the session list into a rail.
  if (!desktop) return { mode: "drawer", size: 0, rail: false } as const;
  if (width < 600 || height < chrome.wideWindow.height) return { mode: "page", size: 0, rail: false } as const;
  const sheet = { mode: "sheet", size: 0, rail: false } as const;
  // A compact desktop moves the session list into a drawer.
  const area = inner - (width < chrome.wideWindow.width ? 0 : sidebar);
  const rounded = Math.min(420, Math.max(360, Math.round((area * 0.3) / 4) * 4));
  const size = Math.min(rounded, area - chatReserve);
  return size < minDetailWidth ? sheet : ({ mode: "panel", size, rail: false } as const);
}
