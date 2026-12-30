// Fixed bold face from the terminal splash. Both surfaces use the same
// single baseline and reserve the last kerning cell when testing for fit.
const glyphs: Record<string, string[]> = {
  D: ["██▀▀▄▄", "██  ██", "██  ██", "██  ██", "██▄▄▀▀"],
  S: ["██▀▀▀▀", "██    ", " ▀▀▀▀▄", "    ██", "██▄▄▄▀"],
  H: ["██  ██", "██  ██", "██▀▀██", "██  ██", "██  ██"],
  N: ["██  ██", "███ ██", "██ ███", "██  ██", "██  ██"],
};
export const SPLASH_TITLE = "DSH NSH";
const lines = glyphs.D.map((_, y) => SPLASH_TITLE.split(" ").map(word =>
  Array.from(word, letter => glyphs[letter][y]).join(" ")).join("   "));
export const splashWordmark = { lines, columns: lines[0].length + 1, rows: lines.length };

// A horizontal wave of dots settles into the existing five-row wordmark.
export function splashFrame(progress: number) {
  const edge = Math.floor(progress * (splashWordmark.columns + 12));
  if (edge >= splashWordmark.columns) return { lines, edge };
  const frame = lines.map((row, y) =>
    Array.from(row, (glyph, x) => {
      if (x < edge) return glyph;
      const phase = (x * 17 + y * 13) % 11;
      const wave = Math.sin((x + edge) * 0.32) * (1 - progress);
      const distance = Math.abs(y - 2 - wave);
      if (x - edge < 7 && glyph !== " ") return ["░", "▒", "▓"][phase % 3];
      if (distance > 0.6 + phase * 0.14) return " ";
      return distance < 0.55 ? "•" : "·";
    }).join(""),
  );
  return { lines: frame, edge };
}
