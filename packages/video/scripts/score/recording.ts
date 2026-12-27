import { lstatSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { rate } from "./synth";

export const videoRoot = resolve(import.meta.dir, "../..");

// Never fall through to a different track if an explicit file is invalid.
export function musicSource(input = process.env.FILM_MUSIC, root = videoRoot) {
  if (input === "interline") return input;
  const cache = join(root, ".cache/film-music.mp3");
  if (input === undefined && !lstatSync(cache, { throwIfNoEntry: false })) {
    console.warn("No local film music; Interline is the clean-build default.");
    return "interline";
  }
  const source = resolve(input ?? cache);
  if (
    !source.toLowerCase().endsWith(".mp3") ||
    !statSync(source, { throwIfNoEntry: false })?.isFile()
  ) {
    throw new Error(`Expected a local MP3: ${source}`);
  }
  return source;
}

// Read only local MP3 audio through the same bundled Remotion tool as the
// rest of the film. Stripping tags produces a 44-byte PCM header on stdout.
export function decode(source: string) {
  const { success, stdout, stderr } = Bun.spawnSync(
    [
      process.execPath,
      "run",
      "remotion",
      "ffmpeg",
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-protocol_whitelist",
      "file",
      "-f",
      "mp3",
      "-i",
      source,
      "-vn",
      "-t",
      "31",
      "-ar",
      String(rate),
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      "-map_metadata",
      "-1",
      "-fflags",
      "+bitexact",
      "-f",
      "wav",
      "pipe:1",
    ],
    { cwd: videoRoot, maxBuffer: 8 * 1024 * 1024 },
  );
  if (!success || stdout.toString("ascii", 36, 40) !== "data") {
    throw new Error(`Could not decode film music: ${stderr.toString().trim()}`);
  }
  return new Int16Array(stdout.buffer, stdout.byteOffset + 44, (stdout.length - 44) / 2);
}

// One continuous, native-speed excerpt. Starting 10,000 samples in retains
// the first attack and places the 15.84 s downbeat under the terminal logo.
export function excerpt(pcm: Int16Array, seconds: number) {
  const first = 10_000;
  const count = Math.round(rate * seconds);
  if (pcm.length < 2 * (first + count)) throw new Error("MP3 is shorter than the film excerpt");
  const audio = new Float32Array(count * 2);
  const gain = 10 ** (-1.9 / 20) / 32768;
  for (let i = 0; i < count; i++) {
    const head = i / (rate * 0.01);
    const tail = (count - i - rate * 0.05) / (rate * 1.2);
    const x = Math.max(0, Math.min(1, head, tail));
    const level = gain * x * x * (3 - 2 * x);
    audio[i * 2] = pcm[(first + i) * 2] * level;
    audio[i * 2 + 1] = pcm[(first + i) * 2 + 1] * level;
  }
  return audio;
}
