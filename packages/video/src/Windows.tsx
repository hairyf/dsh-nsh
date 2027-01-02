import {
  AbsoluteFill,
  Easing,
  Freeze,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { desktop } from "./timeline";

import { Caption, Capture, mix, move, Plane, settle, Shade } from "./motion";

// The source stays fixed as focus passes from one live UI layer to the next.
function Recording({
  shot,
  left = 0,
  top = 0,
  width = 1920,
}: {
  shot: typeof desktop;
  left?: number;
  top?: number;
  width?: number;
}) {
  let offset = 0;
  return shot.ranges.map(([start, end]) => {
    const from = offset;
    offset += end - start;
    return (
      <Sequence key={start} from={from} durationInFrames={end - start}>
        <OffthreadVideo
          muted
          transparent
          src={staticFile(shot.file)}
          trimBefore={start}
          style={{
            position: "absolute",
            left,
            top,
            width,
            height: (width * 9) / 16,
            maxWidth: "none",
          }}
        />
      </Sequence>
    );
  });
}

// In this take the native inspector briefly paints over the request while
// the chat is still moving. Use the real closed/open frames for those eight
// intervening frames. Every region moves by whole pixels at its original scale.
function Workspace({ frame }: { frame: number }) {
  const closed = 131; // source 260
  const open = 140; // source 269
  if (frame <= closed || frame >= open) return <Recording shot={desktop} />;

  const p = move(frame, closed, open, Easing.inOut(Easing.sin));
  const dx = (distance: number) => Math.round(distance * p);
  const panel = 1920 - dx(540);
  const seam = 1200 - dx(176);
  const region = (x: number, y: number, right: number, bottom: number, offset: number) => (
    <AbsoluteFill style={{ clipPath: `inset(${y}px ${1920 - right}px ${1080 - bottom}px ${x}px)` }}>
      <Recording shot={desktop} left={offset} />
    </AbsoluteFill>
  );
  return (
    <>
      <Freeze frame={closed}>
        <Recording shot={desktop} />
        {region(428, 135, seam, 1080, -dx(176))}
        {region(seam, 135, panel, 1080, -dx(365))}
      </Freeze>
      <Freeze frame={open}>
        {region(panel, 60, 1920, 1080, panel - 1380)}
      </Freeze>
    </>
  );
}

export function Desktop() {
  const f = useCurrentFrame();
  const pick = move(f, 18, 23) - move(f, 62, 69);
  const chosen = move(f, 60, 67);
  const close = move(f, 57, 67);
  const depth = move(f, 0, 18);
  const travel = move(f, 6, 32);
  const handoff = move(f, 53, 69);
  const ease = Easing.inOut(Easing.sin);
  // The toolbar text is already at native scale. Slide it back to its source
  // coordinates while revealing the rest of the same uninterrupted take.
  const wide = move(f, 65, 75, ease);
  const left = Math.round(140 * (1 - wide));
  const top = Math.round(-77 * (1 - wide));
  if (wide === 1) return <Workspace frame={f} />;
  // The native list goes 7 → 3 → 2 rows, then opens the provider step.
  // Follow its lower edge without moving the text.
  const bottom =
    656 - 200 * move(f, 28, 32, ease) - 50 * move(f, 33, 37, ease) + 7 * move(f, 50, 54, ease);
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      <AbsoluteFill
        style={{
          maskImage: "linear-gradient(90deg,transparent 20%,#000 46%,#000 94%,transparent)",
          opacity: (0.52 - 0.38 * pick) * (1 - wide),
          filter: `blur(${3 * pick + 6 * chosen}px)`,
        }}
      >
        <Recording shot={desktop} left={left} top={top} />
      </AbsoluteFill>
      <AbsoluteFill style={{ clipPath: `inset(${(1 - pick) * 780 + 169}px 0 0 0)` }}>
        <AbsoluteFill
          style={{
            maskImage: "linear-gradient(90deg,transparent 34%,black 43%,black 86%,transparent)",
            opacity: pick * 0.27,
          }}
        >
          <Recording shot={desktop} left={140} top={-77} />
        </AbsoluteFill>
      </AbsoluteFill>
      {/* A fixed crop of the native picker; its height changes with the actual search. */}
      {f >= 18 && f < 69 && (
        <AbsoluteFill
          style={{
            clipPath: `inset(153px 400px ${1080 - bottom}px 680px round 18px)`,
            opacity: pick,
          }}
        >
          <Recording shot={desktop} left={140} top={-77} />
        </AbsoluteFill>
      )}
      <AbsoluteFill
        style={{
          // The new Model / Reasoning effort popover sits immediately above the selection.
          clipPath: f >= 9 && f < 18
            ? "inset(745px 145px 133px 1400px round 14px)"
            : "inset(890px 145px 133px 1480px round 14px)",
          opacity: 1 - 0.38 * pick,
          transform: `translate(${left - 140}px, ${top + 77}px)`,
          maskImage: "linear-gradient(90deg,transparent 71%,black 75%,black 92%,transparent 94%)",
        }}
      >
        <Recording shot={desktop} left={140} top={-77} />
      </AbsoluteFill>
      {wide > 0 && (
        <AbsoluteFill style={{ opacity: wide }}>
          <Recording shot={desktop} left={left} top={top} />
        </AbsoluteFill>
      )}
      <Caption f={f + 5} start={0} end={70} label="DESKTOP" lines={["在会话中", "切换模型"]} />
      <div
        style={{
          position: "absolute",
          left: 128,
          top: 723,
          height: 2,
          width: 185 * depth * (1 - close),
          background: "#555",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: 2,
            width: 95,
            background: "linear-gradient(90deg, transparent, white)",
            transform: `translateX(${280 * travel - 95}px)`,
          }}
        />
      </div>
      {/* Sweep below the picker and the toolbar, never over the controls. */}
      {handoff > 0 && handoff < 1 && (
        <svg
          width="1920"
          height="1080"
          style={{
            position: "absolute",
            opacity: 0.82 * move(f, 53, 58) * (1 - move(f, 65, 69)),
            transform: `translate(${left - 140}px, ${top + 77}px)`,
          }}
        >
          <path
            d="M128 724 H519 Q539 724 553 738 L757 942 Q770 955 788 955 H1680"
            fill="none"
            stroke="#ddd"
            strokeWidth="3"
            pathLength={1}
            strokeDasharray="0.16 1"
            strokeDashoffset={0.16 - 1.16 * handoff}
          />
        </svg>
      )}
    </AbsoluteFill>
  );
}

export function Bot({ f }: { f: number }) {
  const wipe = move(f, 481, 503),
    wide = move(f, 546, 572);
  const track = settle(f, 491, 554);
  return (
    <AbsoluteFill
      style={{
        background: "#000",
        clipPath: `polygon(${(1 - wipe) * 121 - 20}% 0,100% 0,100% 100%,${(1 - wipe) * 121}% 100%)`,
      }}
    >
      <Plane
        width={mix(2600 - 195 * track, 1728, wide)}
        aspect={1.6}
        u={mix(0.53, 0.5, wide)}
        v={mix(0.4 + 0.12 * track, 0.5, wide)}
        x={mix(1365, 960, wide)}
      >
        <Capture name="bot" />
      </Plane>
      <Shade opacity={1 - wide} />
      <Caption f={f} start={499} end={564} label="BOT MODE" lines={["切换模式", "团队协作"]} />
    </AbsoluteFill>
  );
}
