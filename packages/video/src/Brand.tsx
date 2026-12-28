import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { mix, mono, move, settle } from "./motion";
import { Particles } from "./Particles";
import { OpeningTagline } from "./OpeningTagline";
import { desktopStart } from "./timeline";

// The first reveal follows the rounded chevron negative space of icon.svg.
export const openingOverlap = 4;
export function aperture(frame: number) {
  const amount = move(frame, desktopStart - openingOverlap, desktopStart + 10);
  const size = mix(240, 28_300, amount ** 2);
  const scale = size / 1024;
  const px = (x: number) => 960 + (x - 568) * scale;
  const py = (y: number) => 540 + (y - 512) * scale;
  const point = (x: number, y: number) => `${px(x)} ${py(y)}`;
  const radius = (value: number) => value * scale;
  return `path("M ${point(484, 292)} A ${radius(67.882)} ${radius(67.882)} 0 0 0 ${point(388, 388)} L ${point(476, 476)} A ${radius(50.912)} ${radius(50.912)} 0 0 1 ${point(476, 548)} L ${point(388, 636)} A ${radius(67.882)} ${radius(67.882)} 0 0 0 ${point(484, 732)} L ${point(656, 560)} A ${radius(67.882)} ${radius(67.882)} 0 0 0 ${point(656, 464)} Z")`;
}

export function Opening() {
  const f = useCurrentFrame();
  const appear = settle(f, -4, 15);
  const lockup = 1 - move(f, desktopStart - 13, desktopStart - 4);
  const size = mix(240, 184, lockup);
  const x = mix(947, 610, lockup);
  const through = move(f, desktopStart - openingOverlap, desktopStart + 5);
  const stroke = move(f, desktopStart - 12, desktopStart - 3);
  const follow = move(f, desktopStart - 4, desktopStart + 5);
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <AbsoluteFill
        style={{
          opacity: 0.78 * appear,
          maskImage: "linear-gradient(90deg,#000 9%,transparent 31%,transparent 69%,#000 91%)",
        }}
      >
        <Particles />
      </AbsoluteFill>
      <OpeningTagline />
      <Img
        src={staticFile("icon.svg")}
        style={{
          position: "absolute",
          left: x - size / 2,
          top: 540 - size / 2,
          width: size,
          height: size,
          opacity: appear * (1 - through),
          transformOrigin: "55.46% 50%",
          transform: `scale(${0.76 + 0.24 * appear + 0.28 * through})`,
        }}
      />
      {stroke > 0 && follow < 1 && (
        <svg
          width="1920"
          height="1080"
          style={{ position: "absolute", opacity: 0.8 * (1 - follow) }}
        >
          <path
            transform={`translate(${x + 128 * follow} 540) scale(${size / 1024 + follow * 1.2})`}
            d="M-76 -172 L96 0 L-76 172"
            fill="none"
            stroke="#e8e8e8"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            pathLength={1}
            strokeDasharray={`${stroke} 1`}
          />
        </svg>
      )}
      <div
        style={{
          position: "absolute",
          top: 450,
          left: x + 104,
          fontSize: 151,
          fontWeight: 700,
          lineHeight: "180px",
          letterSpacing: "-.047em",
          overflow: "hidden",
          clipPath: `inset(0 ${100 * (1 - lockup)}% 0 0)`,
          whiteSpace: "nowrap",
        }}
      >
        {[..."DSH NSH"].map((letter, i) => (
          <span
            key={i}
            style={{
              display: "inline-block",
              whiteSpace: "pre",
              transform: `translateY(${104 * (1 - settle(f, i - 3, i + 11))}%)`,
            }}
          >
            {letter}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
}

export const signatureLead = 15;
export function Signature() {
  const f = useCurrentFrame() - signatureLead;
  const rule = move(f, -signatureLead, 0);
  const reveal = settle(f, -3, 16);
  const url = settle(f, 1, 21);
  const fold = move(f, -15, -1);
  const release = move(f, -1, 21);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
      {release < 1 &&
        [-1, 1].map((side) => (
          <div
            key={side}
            style={{
              position: "absolute",
              width: 3 + 4 * Math.sin(Math.PI * move(f, -9, 2)),
              height: mix(340, 104, move(f, -6, 6)),
              background: "linear-gradient(transparent, #ddd 40%, #ddd 60%, transparent)",
              opacity: 0.8 * move(f, -15, -9) * (1 - release),
              transform: `translateX(${side * (960 * (1 - fold) + 24 * release)}px)`,
            }}
          />
        ))}
      <div style={{ width: 2, height: mix(1080, 104, rule), background: "#aaa", opacity: rule }} />
      <div
        style={{
          position: "absolute",
          right: 1016,
          fontSize: 136,
          fontWeight: 700,
          letterSpacing: "-.055em",
          clipPath: `inset(0 0 0 ${100 * (1 - reveal)}%)`,
          transform: `translateX(${24 * (1 - reveal)}px)`,
        }}
      >
        DSH NSH
      </div>
      <div
        style={{
          position: "absolute",
          left: 1016,
          color: "#e0e0e0",
          font: `43px ${mono}`,
          clipPath: `inset(0 ${100 * (1 - url)}% 0 0)`,
          transform: `translateX(${-24 * (1 - url)}px)`,
        }}
      >
        github.com/hairyf/dsh-nsh
      </div>
    </AbsoluteFill>
  );
}
