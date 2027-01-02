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

  // Original SVG elements from lucide-static@1.61.0/icons. See LICENSE-LUCIDE.
  "file-diff": [
    {
      tag: "path",
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
    },
    { tag: "path", d: "M9 10h6" },
    { tag: "path", d: "M12 13V7" },
    { tag: "path", d: "M9 17h6" },
  ],
  globe: [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "path", d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" },
    { tag: "path", d: "M2 12h20" },
  ],
  "message-square-plus": [
    {
      tag: "path",
      d: "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
    },
    { tag: "path", d: "M12 8v6" },
    { tag: "path", d: "M9 11h6" },
  ],
  puzzle: [
    {
      tag: "path",
      d: "M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z",
    },
  ],
  maximize: [
    { tag: "path", d: "M8 3H5a2 2 0 0 0-2 2v3" },
    { tag: "path", d: "M21 8V5a2 2 0 0 0-2-2h-3" },
    { tag: "path", d: "M3 16v3a2 2 0 0 0 2 2h3" },
    { tag: "path", d: "M16 21h3a2 2 0 0 0 2-2v-3" },
  ],
  minimize: [
    { tag: "path", d: "M8 3v3a2 2 0 0 1-2 2H3" },
    { tag: "path", d: "M21 8h-3a2 2 0 0 1-2-2V3" },
    { tag: "path", d: "M3 16h3a2 2 0 0 1 2 2v3" },
    { tag: "path", d: "M16 21v-3a2 2 0 0 1 2-2h3" },
  ],
  "mouse-pointer-2": [
    {
      tag: "path",
      d: "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z",
    },
  ],
  inspect: [
    {
      tag: "path",
      d: "M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z",
    },
    { tag: "path", d: "M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6" },
  ],
  camera: [
    {
      tag: "path",
      d: "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z",
    },
    { tag: "circle", cx: 12, cy: 13, r: 3 },
  ],
  "arrow-left": [
    { tag: "path", d: "m12 19-7-7 7-7" },
    { tag: "path", d: "M19 12H5" },
  ],
  "arrow-right": [
    { tag: "path", d: "M5 12h14" },
    { tag: "path", d: "m12 5 7 7-7 7" },
  ],
  "corner-down-left": [
    { tag: "path", d: "M20 4v7a4 4 0 0 1-4 4H4" },
    { tag: "path", d: "m9 10-5 5 5 5" },
  ],
  archive: [
    { tag: "rect", width: 20, height: 5, x: 2, y: 3, rx: 1 },
    { tag: "path", d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" },
    { tag: "path", d: "M10 12h4" },
  ],
  "archive-restore": [
    { tag: "rect", width: 20, height: 5, x: 2, y: 3, rx: 1 },
    { tag: "path", d: "M4 8v11a2 2 0 0 0 2 2h2" },
    { tag: "path", d: "M20 8v11a2 2 0 0 1-2 2h-2" },
    { tag: "path", d: "m9 15 3-3 3 3" },
    { tag: "path", d: "M12 12v9" },
  ],
  "ellipsis-vertical": [
    { tag: "circle", cx: 12, cy: 12, r: 1 },
    { tag: "circle", cx: 12, cy: 5, r: 1 },
    { tag: "circle", cx: 12, cy: 19, r: 1 },
  ],
  pin: [
    { tag: "path", d: "M12 17v5" },
    {
      tag: "path",
      d: "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
    },
  ],
  history: [
    { tag: "path", d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" },
    { tag: "path", d: "M3 3v5h5" },
    { tag: "path", d: "M12 7v5l4 2" },
  ],
  monitor: [
    { tag: "rect", width: 20, height: 14, x: 2, y: 3, rx: 2 },
    { tag: "line", x1: 8, x2: 16, y1: 21, y2: 21 },
    { tag: "line", x1: 12, x2: 12, y1: 17, y2: 21 },
  ],
  "folder-plus": [
    { tag: "path", d: "M12 10v6" },
    { tag: "path", d: "M9 13h6" },
    {
      tag: "path",
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
    },
  ],
  "square-pen": [
    { tag: "path", d: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" },
    {
      tag: "path",
      d: "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z",
    },
  ],
  shield: [
    {
      tag: "path",
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    },
  ],
  radio: [
    { tag: "path", d: "M16.247 7.761a6 6 0 0 1 0 8.478" },
    { tag: "path", d: "M19.075 4.933a10 10 0 0 1 0 14.134" },
    { tag: "path", d: "M4.925 19.067a10 10 0 0 1 0-14.134" },
    { tag: "path", d: "M7.753 16.239a6 6 0 0 1 0-8.478" },
    { tag: "circle", cx: 12, cy: 12, r: 2 },
  ],
  cloud: [{ tag: "path", d: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" }],
  laptop: [
    {
      tag: "path",
      d: "M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z",
    },
    { tag: "path", d: "M20.054 15.987H3.946" },
  ],
  circle: [{ tag: "circle", cx: 12, cy: 12, r: 10 }],
  "circle-dot": [
    { tag: "circle", cx: 12, cy: 12, r: 1 },
    { tag: "circle", cx: 12, cy: 12, r: 10 },
  ],
  "users-round": [
    { tag: "path", d: "M18 21a8 8 0 0 0-16 0" },
    { tag: "circle", cx: 10, cy: 8, r: 5 },
    { tag: "path", d: "M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3" },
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

export function drawLucide(
  cx: CanvasRenderingContext2D,
  width: number,
  name: LucideName,
  tint: string,
  weight = 2,
  filled = name === "play" || name === "square-filled",
) {
  cx.scale(width / 24, width / 24);
  cx.strokeStyle = tint;
  if (filled) cx.fillStyle = tint;
  cx.lineWidth = weight;
  cx.lineCap = "round";
  cx.lineJoin = "round";
  for (const el of lucide[name]) draw(cx, el, filled);
}

export function LucideIcon(props: { name: LucideIconName; size?: number; tint: string }) {
  const size = props.size ?? 20;
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size, height: size }}
      draw={(cx, { width }) => drawLucide(cx, width, props.name, props.tint)}
    />
  );
}
