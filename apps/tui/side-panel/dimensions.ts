// All calculations are in terminal cells. The seam belongs to neither pane.
export const CHAT_MIN_COLUMNS = 64;
export const PANEL_MIN_COLUMNS = 28;
export const DIVIDER_COLUMNS = 1;
export const DEFAULT_RATIO = 0.68;
export const ZOOM_TARGET_RATIO = 0.20;
export const RESIZE_STEP_COLUMNS = 4;

export function canSplit(columns: number) {
  return columns >= CHAT_MIN_COLUMNS + PANEL_MIN_COLUMNS + DIVIDER_COLUMNS;
}

export function resolveSplit(columns: number, ratio: number) {
  const chat = Math.min(columns - PANEL_MIN_COLUMNS - DIVIDER_COLUMNS,
    Math.max(CHAT_MIN_COLUMNS, Math.floor(columns * ratio)));
  return { chat, panel: columns - chat - DIVIDER_COLUMNS };
}

export function resolveSidePanelGeometry(input: {
  columns: number; open: boolean; zoom: boolean; ratio: number;
}) {
  if (!input.open || !canSplit(input.columns)) return null;
  return resolveSplit(input.columns, input.zoom ? ZOOM_TARGET_RATIO : input.ratio);
}

export function resizeRatio(columns: number, chat: number) {
  // Store the middle of the cell: a round trip through Rust f32 and floor
  // must not move the divider by another cell on every drag.
  const next = resolveSplit(columns, (chat + 0.5) / columns);
  return (next.chat + 0.5) / columns;
}

export function nudgeRatio(columns: number, ratio: number, deltaColumns: number) {
  if (columns <= 0) return ratio;
  const max = Math.max(0, (columns - PANEL_MIN_COLUMNS - DIVIDER_COLUMNS) / columns);
  return Math.min(max, Math.max(CHAT_MIN_COLUMNS / columns, ratio + deltaColumns / columns));
}
