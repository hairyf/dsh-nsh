import { chrome } from "../config/layout";

type DetailArea = {
  width: number;
  height: number;
  inner: number;
  sidebar: number;
  desktop: boolean;
};

export function detailGeometry({ width, height, inner, sidebar, desktop }: DetailArea) {
  // Rotation must not replace a mobile workspace or force the session list into a rail.
  if (!desktop) return { mode: "drawer", size: 0, rail: false } as const;
  if (width < 600 || height < chrome.wideWindow.height) return { mode: "page", size: 0, rail: false } as const;
  const sheet = { mode: "sheet", size: 0, rail: false } as const;
  if (width < chrome.wideWindow.width) return sheet;

  // The desktop sidebar is independent of the detail panel's visibility.
  const area = inner - sidebar;
  const rounded = Math.min(420, Math.max(360, Math.round((area * 0.3) / 4) * 4));
  const size = Math.min(rounded, area - 480);
  return size < 320 ? sheet : ({ mode: "panel", size, rail: false } as const);
}
