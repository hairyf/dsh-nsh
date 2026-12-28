import {
  AbsoluteFill,
  Easing,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { mono, move, settle } from "./motion";
import { session } from "./timeline";

// Enter opens directly onto the real full-width viewport. Only the aperture
// moves, and it is gone before the live question starts.
export const enterFrame = 28;
export const revealFrames = 9;
export function sessionAperture(frame: number) {
  const remaining = 1 - move(frame, -1, revealFrames, Easing.inOut(Easing.sin));
  return remaining > 0 ? `inset(${46 * remaining}% 0 ${54 * remaining}% 0)` : "none";
}

export function Session() {
  let offset = 0;
  return (
    <>
      {session.ranges.map(([start, end]) => {
        const from = offset;
        offset += end - start;
        return (
          <Sequence key={start} from={from} durationInFrames={end - start}>
            <OffthreadVideo
              muted
              src={staticFile(session.file)}
              trimBefore={start}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          </Sequence>
        );
      })}
    </>
  );
}

// The original film's typographic prompt is a single rendering of the actual
// command. Its four glyphs and the shutter follow the recorded keystrokes.
export const preRoll = 14;
export function Terminal() {
  const f = useCurrentFrame() - preRoll;
  const enter = settle(f, -preRoll, 5);
  const rise = move(f, -preRoll + 3, 0);
  const cursor = move(f, -preRoll, -4);
  const letters = [7, 11, 15, 19].filter((t) => t <= f).length;
  return (
    <AbsoluteFill style={{ background: `rgba(12,12,12,${move(f, -8, 0)})` }}>
      {/* The nearer metric rule narrows to the prompt's first caret. */}
      {f < -2 && (
        <div
          style={{
            position: "absolute",
            left: 654 - 236 * cursor,
            top: 454 - 12 * cursor,
            width: 2 + 9 * cursor,
            height: 172 - 62 * cursor,
            background: "#fff",
            opacity: move(f, -preRoll, -8) * (1 - move(f, -6, -2)),
          }}
        />
      )}
      <AbsoluteFill style={{ opacity: rise, transform: `translateX(${1020 * (1 - enter)}px)` }}>
        <div
          style={{
            position: "absolute",
            left: 300,
            top: 329,
            color: "#aaa",
            font: `32px ${mono}`,
            letterSpacing: 4,
          }}
        >
          TERMINAL
        </div>
        <div
          style={{
            position: "absolute",
            left: 288,
            top: 409,
            font: `bold 120px/1.4 ${mono}`,
            letterSpacing: -4,
          }}
        >
          <span style={{ color: "#888" }}>&gt; </span>
          {"dnsh".slice(0, letters)}
          <span style={{ opacity: move(f, 0, 2) }}>▏</span>
        </div>
        <div
          style={{
            position: "absolute",
            left: 300,
            top: 661,
            fontSize: 53,
            fontWeight: 700,
            opacity: enter,
          }}
        >
          在终端开启会话
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
