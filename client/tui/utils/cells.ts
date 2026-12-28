// NSH renders in logical pixels, but panel breakpoints and clipping use cells.
// Keep combining marks and joined emoji with their leading code point.
function clusters(value: string): [string, number][] {
  const out: [string, number][] = [];
  let join = false;
  let regional = false;
  // oxlint-disable-next-line no-control-regex -- ANSI styling has no cell width.
  for (const glyph of value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")) {
    const cp = glyph.codePointAt(0)!;
    if (cp < 32 || (cp >= 127 && cp < 160)) continue;
    const flag = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    const prev = out[out.length - 1];
    if (
      prev &&
      (join || (regional && flag) || /[\p{Mark}\u200b-\u200f\p{Emoji_Modifier}]/u.test(glyph))
    ) {
      prev[0] += glyph;
      if (flag || cp === 0xfe0f) prev[1] = 2;
      join = cp === 0x200d;
      regional = false;
      continue;
    }
    const wide = cp >= 0x1100 && (cp <= 0x115f || cp === 0x2329 || cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe10 && cp <= 0xfe6f) ||
      (cp >= 0xff01 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd));
    out.push([glyph, wide ? 2 : 1]);
    regional = flag;
  }
  return out;
}

export function cellWidth(text: string) {
  return clusters(text).reduce((sum, [, width]) => sum + width, 0);
}

export function truncateCells(text: string, columns: number) {
  if (columns < 1) return "";
  let result = "";
  let used = 0;
  let beforeEllipsis = "";
  for (const [glyph, width] of clusters(text)) {
    if (used + width > columns) return beforeEllipsis + "…";
    result += glyph;
    used += width;
    if (used < columns) beforeEllipsis = result;
  }
  return result;
}
