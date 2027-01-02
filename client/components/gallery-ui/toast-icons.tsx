import { Canvas, type CanvasRenderingContext2D, Path2D } from "nsh";

// Gallery subset of lucide-static 1.61.0. See LICENSE-LUCIDE.
/** One element of a Lucide icon, on its 24 × 24 grid. */
export type LucideElement =
  | { tag: "path"; d: string }
  | { tag: "circle"; cx: number; cy: number; r: number }
  | { tag: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx?: number; ry?: number }
  | { tag: "line"; x1: number; y1: number; x2: number; y2: number }
  | { tag: "polyline" | "polygon"; points: string };

export const lucide = {
  key: [
    { tag: "path", d: "m2 21 9.6-9.6" },
    { tag: "path", d: "m7.5 15.5 2.3 2.3a1 1 0 0 1 0 1.4l-2.1 2.1a1 1 0 0 1-1.4 0L4 19" },
    { tag: "circle", cx: 15.5, cy: 7.5, r: 5.5 },
  ],
  activity: [
    {
      tag: "path",
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
    },
  ],
  server: [
    { tag: "rect", width: 20, height: 8, x: 2, y: 2, rx: 2 },
    { tag: "rect", width: 20, height: 8, x: 2, y: 14, rx: 2 },
    { tag: "line", x1: 6, x2: 6.01, y1: 6, y2: 6 },
    { tag: "line", x1: 6, x2: 6.01, y1: 18, y2: 18 },
  ],
  "folder-search": [
    {
      tag: "path",
      d: "M10.7 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v4.1",
    },
    { tag: "path", d: "m21 21-1.9-1.9" },
    { tag: "circle", cx: 17, cy: 17, r: 3 },
  ],
  "rotate-cw": [
    { tag: "path", d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" },
    { tag: "path", d: "M21 3v5h-5" },
  ],
  "list-tree": [
    { tag: "path", d: "M8 5h13" },
    { tag: "path", d: "M13 12h8" },
    { tag: "path", d: "M13 19h8" },
    { tag: "path", d: "M3 10a2 2 0 0 0 2 2h3" },
    { tag: "path", d: "M3 5v12a2 2 0 0 0 2 2h3" },
  ],
  "circle-question-mark": [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "path", d: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" },
    { tag: "path", d: "M12 17h.01" },
  ],
  command: [
    { tag: "path", d: "M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3" },
  ],
  "circle-check": [
    { tag: "circle", cx: 12.0, cy: 12.0, r: 10.0 },
    { tag: "path", d: "m16 9-5.5 5.5L8 12" },
  ],
  "circle-x": [
    { tag: "circle", cx: 12.0, cy: 12.0, r: 10.0 },
    { tag: "path", d: "m15 9-6 6" },
    { tag: "path", d: "m9 9 6 6" },
  ],
  info: [
    { tag: "circle", cx: 12.0, cy: 12.0, r: 10.0 },
    { tag: "path", d: "M12 16v-4" },
    { tag: "path", d: "M12 8h.01" },
  ],
  "loader-circle": [{ tag: "path", d: "M21 12a9 9 0 1 1-6.219-8.56" }],
  "triangle-alert": [
    { tag: "path", d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" },
    { tag: "path", d: "M12 9v4" },
    { tag: "path", d: "M12 17h.01" },
  ],
  x: [
    { tag: "path", d: "M18 6 6 18" },
    { tag: "path", d: "m6 6 12 12" },
  ],
  "list-end": [
    { tag: "path", d: "M16 5H3" },
    { tag: "path", d: "M16 12H3" },
    { tag: "path", d: "M9 19H3" },
    { tag: "path", d: "m16 16-3 3 3 3" },
    { tag: "path", d: "M21 5v12a2 2 0 0 1-2 2h-6" },
  ],
  "corner-down-right": [
    { tag: "path", d: "m15 10 5 5-5 5" },
    { tag: "path", d: "M4 4v7a4 4 0 0 0 4 4h12" },
  ],
  "trash-2": [
    { tag: "path", d: "M10 11v6" },
    { tag: "path", d: "M14 11v6" },
    { tag: "path", d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" },
    { tag: "path", d: "M3 6h18" },
    { tag: "path", d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" },
  ],
  ellipsis: [
    { tag: "circle", cx: 12, cy: 12, r: 1 },
    { tag: "circle", cx: 19, cy: 12, r: 1 },
    { tag: "circle", cx: 5, cy: 12, r: 1 },
  ],
  file: [
    {
      tag: "path",
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
    },
    { tag: "path", d: "M14 2v5a1 1 0 0 0 1 1h5" },
  ],
  image: [
    { tag: "rect", width: 18, height: 18, x: 3, y: 3, rx: 2, ry: 2 },
    { tag: "circle", cx: 9, cy: 9, r: 2 },
    { tag: "path", d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" },
  ],
  "circle-alert": [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "line", x1: 12, x2: 12, y1: 8, y2: 12 },
    { tag: "line", x1: 12, x2: 12.01, y1: 16, y2: 16 },
  ],
  clock: [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "path", d: "M12 6v6l4 2" },
  ],
  "undo-2": [
    { tag: "path", d: "M9 14 4 9l5-5" },
    { tag: "path", d: "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" },
  ],
  play: [
    {
      tag: "path",
      d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
    },
  ],
  "square-filled": [{ tag: "rect", width: 18, height: 18, x: 3, y: 3, rx: 2 }],
  "arrow-up": [
    { tag: "path", d: "m5 12 7-7 7 7" },
    { tag: "path", d: "M12 19V5" },
  ],
} satisfies Record<string, LucideElement[]>;

/** The name of an icon the gallery draws. */
export type LucideName = keyof typeof lucide;
/** The Lucide icons the gallery draws. */
export type LucideIconName = LucideName;

/** The numbers of an SVG `points` list, in pairs. */
function points(list: string): number[] {
  return list
    .trim()
    .split(/[\s,]+/)
    .map(Number);
}

/** Draws one element as Lucide's SVG does: using the original geometry. */
function draw(cx: CanvasRenderingContext2D, el: LucideElement, filled: boolean) {
  switch (el.tag) {
    case "path":
      if (filled) cx.fill(new Path2D(el.d));
      cx.stroke(new Path2D(el.d));
      return;
    case "circle":
      cx.beginPath();
      cx.arc(el.cx, el.cy, el.r, 0, Math.PI * 2);
      break;
    case "ellipse":
      cx.beginPath();
      cx.ellipse(el.cx, el.cy, el.rx, el.ry, 0, 0, Math.PI * 2);
      break;
    case "rect":
      cx.beginPath();
      cx.roundRect(el.x, el.y, el.width, el.height, el.rx ?? 0);
      break;
    case "line":
      cx.beginPath();
      cx.moveTo(el.x1, el.y1);
      cx.lineTo(el.x2, el.y2);
      break;
    case "polyline":
    case "polygon": {
      const p = points(el.points);
      cx.beginPath();
      cx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) cx.lineTo(p[i], p[i + 1]);
      if (el.tag === "polygon") cx.closePath();
      break;
    }
  }
  if (filled) cx.fill();
  cx.stroke();
}

/** A Lucide icon on its 24 × 24 grid, stroked with `tint` (width 2, round caps and joins). */
export function LucideIcon(props: { name: LucideIconName; size?: number; tint: string }) {
  const size = props.size ?? 20;
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size, height: size }}
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        const filled = props.name === "play" || props.name === "square-filled";
        cx.strokeStyle = props.tint;
        if (filled) cx.fillStyle = props.tint;
        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        for (const el of lucide[props.name] as LucideElement[]) draw(cx, el, filled);
      }}
    />
  );
}
