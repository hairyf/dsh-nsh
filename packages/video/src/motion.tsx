import { AbsoluteFill, Easing, Img, interpolate, staticFile } from "remotion";
import type { CSSProperties, ReactNode } from "react";

export const move = (
  frame: number,
  start: number,
  end: number,
  easing = Easing.bezier(0.66, 0.01, 0.2, 1),
) =>
  interpolate(frame, [start, end], [0, 1], {
    easing,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
export const settle = (frame: number, start: number, end: number) =>
  move(frame, start, end, Easing.bezier(0.16, 0.8, 0.26, 1));
export const mix = (a: number, b: number, progress: number) => a + (b - a) * progress;
export const mono = "Consolas, Menlo, monospace";
export const sans = "Arial, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif";
export type Screen = "chat" | "desktop" | "review" | "bot";

// The camera tracks an anchor in the source image. All UI, including controls
// and text, comes from the real captures, not from styled HTML substitutes.
export const Capture = ({ name, style }: { name: Screen; style?: CSSProperties }) => (
  <Img
    src={staticFile(`${name}.png`)}
    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", ...style }}
  />
);

export const Plane = ({
  width,
  aspect,
  x = 960,
  y = 540,
  u = 0.5,
  v = 0.5,
  style,
  children,
}: {
  width: number;
  aspect: number;
  x?: number;
  y?: number;
  u?: number;
  v?: number;
  style?: CSSProperties;
  children: ReactNode;
}) => (
  <div
    style={{
      position: "absolute",
      width,
      height: width / aspect,
      left: x - u * width,
      top: y - (v * width) / aspect,
      transformOrigin: `${100 * u}% ${100 * v}%`,
      ...style,
    }}
  >
    {children}
  </div>
);

export const Caption = ({
  f,
  start,
  end,
  label,
  lines,
  x = 135,
  y = 400,
}: {
  f: number;
  start: number;
  end: number;
  label: string;
  lines: string[];
  x?: number;
  y?: number;
}) => {
  const out = move(f, end - 13, end);
  if (f < start || f >= end) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        opacity: 1 - out,
        transform: `translateY(${-32 * out}px)`,
      }}
    >
      <div
        style={{
          font: `30px ${mono}`,
          letterSpacing: 4,
          color: "#aaa",
          marginBottom: 32,
          opacity: settle(f, start, start + 14),
        }}
      >
        {label}
      </div>
      {lines.map((line, i) => (
        <div
          key={line}
          style={{
            overflow: "hidden",
            whiteSpace: "nowrap",
            fontSize: 84,
            fontWeight: 700,
            letterSpacing: -3,
            lineHeight: 1.28,
          }}
        >
          {[...line].map((char, j) => {
            const on = start + 2 + i * 4 + j * 1.3;
            const p = settle(f, on, on + 18);
            return (
              <span
                key={j}
                style={{ display: "inline-block", transform: `translateY(${106 * (1 - p)}%)` }}
              >
                {char}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export const Shade = ({ opacity = 1 }: { opacity?: number }) => (
  <AbsoluteFill
    style={{
      opacity,
      background: "linear-gradient(90deg,#000 0%,#000 28%,rgba(0,0,0,.94) 33%,transparent 54%)",
    }}
  />
);
