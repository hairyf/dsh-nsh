import { AbsoluteFill, Easing, useCurrentFrame } from "remotion";
import { mix, move } from "./motion";
import sample from "../recordings/metrics/tui-win32-x64.json";

const { median, samples, installPackage } = sample;
const startup = Math.round(median.firstScreenMs);
const menu = Math.round(median.slashMenuMs);
const metrics = [
  { from: 0, to: startup, start: -6, end: 24, unit: "ms", label: "原生启动至首屏输出" },
  { from: startup, to: menu, start: 19, end: 48, unit: "ms", label: "键入 / 至命令候选" },
  {
    from: menu,
    to: installPackage.bytes / 1e6,
    start: 43,
    end: 77,
    unit: "MB",
    label: "安装包大小",
  },
];

const grain = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180">
  <filter id="noise"><feTurbulence type="fractalNoise" baseFrequency="0.86"/></filter>
  <rect width="100%" height="100%" filter="url(#noise)"/>
</svg>`);

export const metricLead = 14;
const rack = Easing.inOut(Easing.sin);
export function Metrics() {
  const f = useCurrentFrame() - metricLead;
  const arrive = move(f, -metricLead, -4, rack);
  const spread = move(f, -metricLead, 3, rack);
  const leave = move(f, 107, 116, rack);
  const foot = move(f, 0, 19, rack) * (1 - move(f, 107, 114, rack));
  // The column grid stays still. Only each figure's own clock controls its
  // counter, focus and settling motion; no later cue moves a resolved value.
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
      <AbsoluteFill
        style={{
          background: "#0a0a0a",
          clipPath: `inset(${975 * (1 - arrive)}px ${1031 * (1 - arrive)}px ${105 * (1 - arrive)}px ${730 * (1 - arrive)}px)`,
        }}
      >
        <AbsoluteFill
          style={{ opacity: 0.047, backgroundImage: `url("data:image/svg+xml,${grain}")` }}
        />
      </AbsoluteFill>

      {/* Hold the selected model's underline through the opening, then let
          it dissolve in place as the first figure becomes visible. */}
      {f < 2 && (
        <div
          style={{
            position: "absolute",
            top: 973,
            left: 730,
            width: 159,
            height: 4,
            background: "#ddd",
            opacity: move(f, -14, -10, rack) * (1 - move(f, -5, 2, rack)),
          }}
        />
      )}
      <div style={{ display: "flex" }}>
        {metrics.map(({ from, to, start, end, unit, label }, i) => {
          const entry = move(f, start - 3, start + 10, rack);
          const focus = move(f, start - 2, end - 7, rack);
          const depart = move(f, 109 - i, 116 - i, rack);
          const count = move(f, start, end, Easing.out(Easing.sin));
          const value = mix(from, to, count).toFixed(unit === "MB" ? 1 : 0);
          return (
            <div
              key={label}
              style={{
                width: 610,
                whiteSpace: "nowrap",
                textAlign: "center",
                filter: `blur(${9 * (1 - focus)}px)`,
                opacity: (0.57 + 0.43 * focus) * entry * (1 - depart),
                transform: `translateY(${22 * (1 - focus) - 18 * depart}px)`,
              }}
            >
              <div
                style={{
                  fontSize: 216,
                  fontVariantNumeric: "tabular-nums",
                  color: "#e5e5e5",
                  fontWeight: 700,
                  letterSpacing: "-.06em",
                  lineHeight: 1,
                }}
              >
                <span
                  style={{
                    display: "inline-block",
                    textAlign: "right",
                    minWidth: unit === "MB" ? "3ch" : "1.8ch",
                  }}
                >
                  {value}
                </span>
                <span
                  style={{
                    color: "#aaa",
                    marginLeft: 17,
                    fontSize: 75,
                    letterSpacing: "-.025em",
                  }}
                >
                  {unit}
                </span>
              </div>
              <div style={{ color: "#999", fontSize: 41, marginTop: 24 }}>{label}</div>
            </div>
          );
        })}
      </div>
      <div
        style={{
          position: "absolute",
          top: 793,
          opacity: foot,
          textAlign: "center",
          color: "#888",
          fontSize: 32,
          lineHeight: 1.65,
        }}
      >
        Windows x64 · TUI v{sample.bundle.version}　计时：预热后 {samples.length} 次中位数，不含 npm
        与内核启动　体积：启动器＋平台包（压缩）
      </div>

      {[-1, 1].map((side) => (
        <div
          key={side}
          style={{
            position: "absolute",
            width: 2,
            height: 172,
            background: "#494949",
            opacity: spread * (1 - leave),
            transform: `translateX(${305 * side}px)`,
          }}
        />
      ))}
    </AbsoluteFill>
  );
}
