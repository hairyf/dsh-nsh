import { AbsoluteFill, Audio, Freeze, Sequence, staticFile, useCurrentFrame } from "remotion";
import { Opening, aperture, openingOverlap, signatureLead, Signature } from "./Brand";
import { Metrics, metricLead } from "./Metrics";
import { enterFrame, preRoll, revealFrames, Session, sessionAperture, Terminal } from "./Terminal";
import { Desktop, Bot } from "./Windows";
import { move, sans } from "./motion";
import {
  desktop,
  desktopStart,
  endStart,
  metricsStart,
  session,
  sessionStart,
  teamStart,
  terminalStart,
} from "./timeline";

export function Film() {
  const frame = useCurrentFrame();
  const open = terminalStart + enterFrame;
  const close = move(frame, endStart - signatureLead, endStart);

  return (
    <AbsoluteFill style={{ background: "#000", color: "white", fontFamily: sans }}>
      <Audio src={staticFile("score.wav")} />
      <Sequence durationInFrames={desktopStart + 11}>
        <Opening />
      </Sequence>
      <Sequence
        name="App"
        from={desktopStart - openingOverlap}
        durationInFrames={desktop.frames + openingOverlap}
      >
        <AbsoluteFill style={{ clipPath: frame < desktopStart + 11 ? aperture(frame) : "none" }}>
          {frame < desktopStart ? (
            <Freeze frame={0}>
              <Desktop />
            </Freeze>
          ) : (
            <Sequence from={openingOverlap}>
              <Desktop />
            </Sequence>
          )}
        </AbsoluteFill>
      </Sequence>
      <Sequence
        from={metricsStart - metricLead}
        durationInFrames={terminalStart - metricsStart + metricLead}
      >
        <Metrics />
      </Sequence>
      <Sequence
        name="dnsh"
        from={terminalStart - preRoll}
        durationInFrames={enterFrame + preRoll + revealFrames}
      >
        <Terminal />
      </Sequence>
      <Sequence name="TUI" from={open} durationInFrames={teamStart + 22 - open}>
        <AbsoluteFill style={{ clipPath: sessionAperture(frame - open) }}>
          {frame < sessionStart ? (
            <Freeze frame={0}>
              <Session />
            </Freeze>
          ) : (
            <Sequence from={sessionStart - open}>
              <Freeze frame={session.frames - 1} active={frame >= teamStart}>
                <Session />
              </Freeze>
            </Sequence>
          )}
        </AbsoluteFill>
      </Sequence>
      <Sequence name="DS Bot" from={teamStart} durationInFrames={endStart - teamStart}>
        <AbsoluteFill
          style={{
            clipPath: `inset(0 ${50 * close}%)`,
            opacity: 1 - move(frame, endStart - 8, endStart),
          }}
        >
          <Bot f={481 + frame - teamStart} />
        </AbsoluteFill>
      </Sequence>
      <Sequence from={endStart - signatureLead}>
        <Signature />
      </Sequence>
    </AbsoluteFill>
  );
}
