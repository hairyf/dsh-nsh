import type { WheelEvent } from "nsh";
import { CELL_HEIGHT } from "../config";

// NSH TUI reports raw wheel notches, three terminal rows per notch. On native
// trackpads keep fractional rows until the gesture crosses a whole row.
export function choiceWheel(
  current: () => number,
  count: () => number,
  select: (index: number) => void,
) {
  let fraction = 0;
  let last = 0;
  return ({ delta, deltaMode }: Pick<WheelEvent, "delta" | "deltaMode">) => {
    if (!delta.y || !count()) return;
    const now = Date.now();
    if (now - last > 250 || fraction * delta.y < 0) fraction = 0;
    last = now;
    fraction += deltaMode === "lines" ? delta.y * 3 : delta.y / CELL_HEIGHT;
    const rows = Math.trunc(fraction);
    fraction -= rows;
    if (rows) select(Math.max(0, Math.min(count() - 1, current() + rows)));
  };
}
