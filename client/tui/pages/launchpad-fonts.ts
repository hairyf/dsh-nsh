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
