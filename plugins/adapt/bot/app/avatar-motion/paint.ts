// DS-Bot e818174f1, Apache-2.0. live.js stage and mobile LiveMark.tsx inks.
import type { CanvasRenderingContext2D } from "nsh";
import { GRADIENTS, INKS, inkName, isHex } from "../../notice/shared/inks.js";
import { CONFETTI_INKS, MARGIN } from "./stage.js";
import { drawShapes } from "./render.js";
import type { Shapes } from "./clock";

export const box = 1 + 2 * MARGIN;
const colors: Record<string, string[]> = INKS;
const gradients = GRADIENTS as unknown as Record<string, [number, string][]>;

function paintInk(ctx: CanvasRenderingContext2D, color: string, dark: boolean) {
  const stops = gradients[color];
  if (stops) {
    const paint = ctx.createLinearGradient(18, 10, 78, 92);
    for (const [offset, stop] of stops) paint.addColorStop(offset, stop);
    return paint;
  }
  return isHex(color) ? color : colors[inkName(color)][dark ? 1 : 0];
}

export function paintMark(ctx: CanvasRenderingContext2D, width: number, shapes: Shapes, color: string, dark: boolean) {
  const scale = width / (100 * box);
  ctx.scale(scale, scale);
  ctx.translate(100 * MARGIN, 100 * MARGIN);
  const confetti = shapes.accent?.kind === "confetti" ? CONFETTI_INKS.map((name) => colors[name][dark ? 1 : 0]) : undefined;
  drawShapes(ctx, shapes, paintInk(ctx, color, dark), confetti);
}
