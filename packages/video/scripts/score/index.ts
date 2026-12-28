import { join } from "node:path";
import {
  desktop,
  desktopStart,
  durationInFrames,
  fps,
  session,
  sessionStart,
  terminal,
  terminalStart,
} from "../../src/timeline";
import { decode, excerpt, videoRoot } from "./recording";
import { click, encodeWave, rate } from "./synth";

function soundtrack(seconds: number, root: string) {
  if (!(seconds > 0 && seconds < 30)) throw new Error("Expected a film under 30 seconds");
  return excerpt(decode(join(root, "recordings/film-music.mp3")), seconds);
}

export function renderMusic(seconds = durationInFrames / fps) {
  return encodeWave(soundtrack(seconds, videoRoot));
}

// Each take has its own source clock. Text edits follow their first visible
// frame (including spaces), while Enter follows the actual press.
function* edits(take: typeof desktop, start: number, frames: number[], enter?: number) {
  let cut = start;
  for (const [first, end] of take.ranges) {
    for (const source of frames) {
      if (source >= first && source < end) {
        yield { frame: cut + source - first, enter: source === enter };
      }
    }
    cut += end - first;
  }
}

export function* terminalKeys() {
  yield* edits(terminal, terminalStart, [7, 11, 15, 19, 28], 28);
  const question = [
    15, 17, 19, 23, 26, 29, 32, 35, 38, 41, 44, 47, 50, 53, 57, 60, 63, 66, 70, 72, 74, 84,
  ];
  yield* edits(session, sessionStart, question, 84);
}

export function renderScore(seconds = durationInFrames / fps, root = videoRoot) {
  const samples = soundtrack(seconds, root);
  // The desktop request has six edits (发布 arrives together). Send was
  // clicked, so there is no seventh key or synthetic confirmation sound.
  const request = edits(desktop, desktopStart, [172, 179, 184, 190, 195, 201]);
  for (const { frame, enter } of [...request, ...terminalKeys()]) {
    click(samples, Math.round((frame * rate) / fps), enter);
  }
  return encodeWave(samples);
}

export async function writeScore(root = videoRoot) {
  await Bun.write(join(root, "public/score.wav"), renderScore(durationInFrames / fps, root));
}

if (import.meta.main) await writeScore();
