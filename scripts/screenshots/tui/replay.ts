// Only the 161×46 NSH demo cells are replayed. Map reset/dim to explicit RGB
// so a user's Windows Terminal color scheme does not change the transcript.
type Cell = { symbol: string; fg: string; bg: string; modifiers: string[] };
type Frame = { format: string; version: number; width: number; height: number; rows: Cell[][] };
const colors: Record<string, string> = {
  cyan: "98;221;211",
  green: "91;211;147",
  red: "255;114;123",
  yellow: "255;205;112",
  darkgray: "33;38;48",
};

function color(value: string, reset: string) {
  if (value === "reset") return reset;
  if (/^#[0-9a-f]{6}$/i.test(value))
    return value
      .slice(1)
      .match(/../g)!
      .map((x) => parseInt(x, 16))
      .join(";");
  if (Object.hasOwn(colors, value)) return colors[value];
  throw new Error(`Unsupported terminal color: ${value}`);
}

function style({ fg, bg, modifiers }: Cell) {
  let fore = color(fg, "237;242;250");
  let back = color(bg, "0;0;0");
  if (modifiers.includes("dim")) fore = bg === "reset" ? "164;167;173" : "174;179;188";
  if (modifiers.includes("reversed")) [fore, back] = [back, fore];
  return `\x1b[0;${modifiers.includes("bold") ? "1;" : ""}38;2;${fore};48;2;${back}m`;
}

export function replay(frame: Frame) {
  if (
    frame.format !== "nsh-tui-cells" ||
    frame.version !== 1 ||
    frame.width !== 161 ||
    frame.height !== 46 ||
    frame.rows.length !== 46
  ) {
    throw new Error("Expected a 161×46 NSH terminal frame");
  }
  let ansi = "\x1b[?25l\x1b[?7l"; // hide caret; writing the last cell must not scroll
  for (const [index, row] of frame.rows.entries()) {
    const text = row.map((cell) => cell.symbol).join("");
    if (
      row.length !== 161 ||
      /loading|failed|retry|[\p{Cc}@]|[a-z]:[\\/]|[\\/]users[\\/]|[\\/]home[\\/]/iu.test(text)
    ) {
      throw new Error(`Unexpected contents in demo row ${index + 1}`);
    }
    ansi += `\x1b[${index + 1};1H`;
    let previous = "";
    for (const cell of row) {
      const current = style(cell);
      if (current !== previous) ansi += current;
      ansi += cell.symbol;
      previous = current;
    }
  }
  return ansi;
}
