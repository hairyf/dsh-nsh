// Half-open source frame intervals [first, end) at native speed.
export const fps = 30;

function take(file: string, ...ranges: [number, number][]) {
  const frames = ranges.reduce((sum, [first, end]) => sum + end - first, 0);
  return { file, frames, ranges };
}

// Trim idle holds, not the six text edits or the click on Send.
export const desktop = take(
  "app/desktop.mp4",
  [7, 31],
  [54, 75],
  [96, 126],
  [167, 204],
  [220, 239],
  [260, 273],
  [298, 310],
  [326, 398],
);
// The command take supplies key timings only; its pixels are not replayed.
export const terminal = take("tui/terminal.mp4", [0, 52]);
// Skip the transient reverse-video tool selection during grep.
export const session = take("tui/session.mp4", [0, 107], [118, 223]);
export const desktopStart = 69;
export const metricsStart = desktopStart + desktop.frames;
export const terminalStart = metricsStart + 120;
export const sessionStart = terminalStart + terminal.frames;
export const teamStart = sessionStart + session.frames;
export const endStart = teamStart + 132;
export const durationInFrames = endStart + 60;
