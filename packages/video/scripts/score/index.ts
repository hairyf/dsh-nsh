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
import { interline } from "./music";
import { decode, excerpt, musicSource, videoRoot } from "./recording";
import { click, encodeWave, rate } from "./synth";

function soundtrack(seconds: number, input?: string) {
  if (!(seconds > 0 && seconds < 30)) throw new Error("Expected a film under 30 seconds");
  const track = musicSource(input);
  return track === "interline" ? interline(seconds) : excerpt(decode(track), seconds);
}

export function renderMusic(seconds = durationInFrames / fps, input?: string) {
  return encodeWave(soundtrack(seconds, input));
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

export function renderScore(seconds = durationInFrames / fps, input?: string) {
  const samples = soundtrack(seconds, input);
  // The desktop request has six edits (发布 arrives together). Send was
  // clicked, so there is no seventh key or synthetic confirmation sound.
  const request = edits(desktop, desktopStart, [172, 179, 184, 190, 195, 201]);
  for (const { frame, enter } of [...request, ...terminalKeys()]) {
    click(samples, Math.round((frame * rate) / fps), enter);
  }
  return encodeWave(samples);
}

export async function writeScore(
  seconds = durationInFrames / fps,
  input = process.env.FILM_MUSIC,
  root = videoRoot,
) {
  const output = Bun.file(join(root, "public/score.wav"));
  const track = musicSource(input, root);
  const wav = renderScore(seconds, track);
  if (track === "interline" && input === undefined) {
    // A clean checkout has no private MP3. Never silently replace an existing
    // custom mix when that file is missing on a subsequent build.
    if ((await output.exists()) && !wav.equals(await output.bytes())) {
      throw new Error(
        "Missing film music. Restore .cache/film-music.mp3 or set FILM_MUSIC explicitly.",
      );
    }
  }
  await Bun.write(output, wav);
}

if (import.meta.main) await writeScore(undefined, process.argv[2]);
