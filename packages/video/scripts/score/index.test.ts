import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopStart,
  durationInFrames,
  endStart,
  fps,
  metricsStart,
  sessionStart,
  teamStart,
  terminalStart,
} from "../../src/timeline";
import { renderMusic, renderScore, terminalKeys, writeScore } from "./index";
import { excerpt, musicSource } from "./recording";
import { click } from "./synth";

const music = renderMusic();
const rate = music.readUInt32LE(24);
const alternative = renderMusic(undefined, "interline");
const pcm = new Int16Array(
  alternative.buffer,
  alternative.byteOffset + 44,
  (alternative.length - 44) / 2,
);

test("an explicit music choice never falls through to a different recording", () => {
  expect(musicSource("interline")).toBe("interline");
  expect(() => musicSource("missing-track.mp3")).toThrow("Expected a local MP3");
  expect(() => musicSource("")).toThrow("Expected a local MP3");
});

test("a clean build works, but lost or corrupt local music cannot replace a custom mix", async () => {
  const root = mkdtempSync(join(tmpdir(), "film-score-"));
  const output = Bun.file(join(root, "public/score.wav"));
  const input = process.env.FILM_MUSIC;
  try {
    delete process.env.FILM_MUSIC;
    await writeScore(undefined, undefined, root);
    const bundled = Buffer.from(await output.bytes());
    expect(bundled.equals(renderScore(undefined, "interline"))).toBe(true);
    const custom = Buffer.from("existing custom mix");
    await Bun.write(output, custom);
    await expect(writeScore(undefined, undefined, root)).rejects.toThrow("Missing film music");
    const cache = join(root, ".cache/film-music.mp3");
    await Bun.write(cache, "not an MP3");
    await expect(writeScore(undefined, undefined, root)).rejects.toThrow("Could not decode");
    expect(custom.equals(await output.bytes())).toBe(true);
    await writeScore(undefined, "interline", root);
    expect(bundled.equals(await output.bytes())).toBe(true);
  } finally {
    if (input !== undefined) process.env.FILM_MUSIC = input;
    rmSync(root, { recursive: true, force: true });
  }
});

test("one continuous stereo excerpt preserves time, fades at both ends and rejects short audio", () => {
  const input = new Int16Array(2 * (10_000 + 2 * rate));
  input.fill(16_384);
  input[2 * (10_000 + rate / 2) + 1] = -8192;
  const audio = excerpt(input, 2);
  expect(audio).toHaveLength(4 * rate);
  expect(audio[0]).toBe(0);
  expect(audio[rate]).toBeCloseTo(0.5 * 10 ** (-1.9 / 20), 5);
  expect(audio[rate + 1]).toBeCloseTo(-0.5 * audio[rate], 5);
  expect(audio[3 * rate]).toBeLessThan(audio[rate]);
  expect(audio.subarray(-rate * 0.1).some(Boolean)).toBe(false);
  expect(() => excerpt(input, 2.1)).toThrow("shorter");
});

test("a quiet switch click is repeatable and confined to a single frame", () => {
  const span = Math.round(rate / fps);
  for (const enter of [false, true]) {
    const a = new Float32Array(6 * span);
    const b = new Float32Array(a.length);
    click(a, span, enter);
    click(b, span, enter);
    expect(a).toEqual(b);
    expect(a.subarray(0, 2 * span).some(Boolean)).toBe(false);
    expect(a.subarray(4 * span).some(Boolean)).toBe(false);
    const peak = Math.max(...a.map(Math.abs));
    expect(peak).toBeGreaterThan(0.005);
    expect(peak).toBeLessThan(0.035);
  }
});

test("only the six desktop edits and 27 terminal keystrokes change the mix", () => {
  const film = renderScore();
  expect(film.equals(renderScore())).toBe(true);
  expect(film.length).toBe(music.length);
  const changed = [];
  const stride = (4 * rate) / fps;
  for (let frame = 0; frame < durationInFrames; frame++) {
    const a = 44 + stride * frame;
    const b = a + stride;
    if (!film.subarray(a, b).equals(music.subarray(a, b))) {
      changed.push(frame);
      const release = a + 4 * rate * 0.024;
      expect(film.subarray(release, b).equals(music.subarray(release, b))).toBe(true);
    }
  }
  expect(changed).toHaveLength(33);
  expect(changed.slice(0, 6).map((f) => f - desktopStart)).toEqual([80, 87, 92, 98, 103, 109]);
  expect(changed.slice(6, 11).map((f) => f - terminalStart)).toEqual([7, 11, 15, 19, 28]);
  expect(changed.slice(11).map((f) => f - sessionStart)).toEqual([
    15, 17, 19, 23, 26, 29, 32, 35, 38, 41, 44, 47, 50, 53, 57, 60, 63, 66, 70, 72, 74, 84,
  ]);
  const submits = Array.from(terminalKeys()).filter((key) => key.enter);
  expect(submits.map((key) => key.frame)).toEqual([terminalStart + 28, sessionStart + 84]);
});

test("the selected track is repeatable, stereo and exactly as long as the film", () => {
  const pcm = new Int16Array(music.buffer, music.byteOffset + 44, (music.length - 44) / 2);
  expect(music.equals(renderMusic())).toBe(true);
  expect(rate).toBe(48_000);
  expect(music.readUInt16LE(22)).toBe(2);
  expect(music.readUInt16LE(34)).toBe(16);
  expect(music.length).toBe(44 + 4 * Math.round((durationInFrames * rate) / fps));
  expect(music.readUInt32LE(40)).toBe(music.length - 44);
  expect(music.readUInt32LE(44)).toBe(0);
  expect(pcm.subarray(-2 * rate * 0.04).some(Boolean)).toBe(false);
  expect(() => renderMusic(30)).toThrow();
});

test("Interline: a stereo mix with headroom for the switches", () => {
  let peak = 0;
  let width = 0;
  for (let i = 0; i < pcm.length; i += 2) {
    peak = Math.max(peak, Math.abs(pcm[i]), Math.abs(pcm[i + 1]));
    width += Math.abs(pcm[i] - pcm[i + 1]);
  }
  expect(peak / 32768).toBeGreaterThan(0.5);
  expect(peak / 32768).toBeLessThan(0.71);
  expect(width).toBeGreaterThan(0);
});

test("Interline: the opening reed theme returns on the desktop and lifts at the team reveal", () => {
  // Check each fundamental in the rendered signal, not the list of notes.
  const hz = [349.23, 466.16, 440, 293.66, 587.33];
  function strength(at: number, frequency: number) {
    const first = Math.round(at * rate);
    let x = 0;
    let y = 0;
    for (let i = 0; i < 0.14 * rate; i++) {
      const sample = pcm[2 * (i + first)] + pcm[2 * (i + first) + 1];
      const phase = (2 * Math.PI * i * frequency) / rate;
      x += sample * Math.cos(phase);
      y += sample * Math.sin(phase);
    }
    return Math.hypot(x, y);
  }
  const team = endStart / fps - 4;
  for (const start of [0, (metricsStart - 66) / fps, team]) {
    for (const [i, offset] of [0, 0.375, 0.75, 1.5].entries()) {
      const levels = hz.map((freq) => strength(start + offset + 0.04, freq));
      expect(levels[start === team && i === 3 ? 4 : i]).toBe(Math.max(...levels));
    }
  }
});

test("Interline: the model picker stays on its opening beat when the desktop grows", () => {
  // Check the downbeat in the PCM rather than deriving it from the metrics.
  const at = Math.round(((desktopStart + 3) * rate) / fps);
  const span = Math.round(rate * 0.065);
  let before = 0;
  let after = 0;
  for (let i = 0; i < span; i++) {
    before += pcm[2 * (at - span + i)] ** 2;
    after += pcm[2 * (at + i)] ** 2;
  }
  expect(after).toBeGreaterThan(4 * before);
});

test("Interline: the kit leaves space for typing, then returns for the reply and team", () => {
  function power(from: number, to: number) {
    const first = Math.round((from * rate) / fps);
    const last = Math.round((to * rate) / fps);
    let energy = 0;
    for (let i = first; i < last; i++) energy += pcm[2 * i] ** 2 + pcm[2 * i + 1] ** 2;
    return energy / (last - first);
  }
  const reply = endStart - 8 * fps;
  const quiet = power(terminalStart, reply);
  const answer = power(reply, teamStart);
  expect(reply).toBeGreaterThan(Math.max(...Array.from(terminalKeys(), ({ frame }) => frame)));
  expect(power(0, 6)).toBeGreaterThan(4 * power(desktopStart - 6, desktopStart));
  expect(power(desktopStart, metricsStart)).toBeGreaterThan(3 * quiet);
  const action = metricsStart - 66;
  const request = desktopStart + 75;
  expect(power(action, action + 15)).toBeGreaterThan(3 * power(request, request + 35));
  expect(power(metricsStart, terminalStart)).toBeGreaterThan(3 * quiet);
  expect(answer).toBeGreaterThan(2 * quiet);
  expect(power(teamStart, endStart)).toBeGreaterThan(1.5 * answer);
  expect(power(endStart, endStart + 6)).toBeGreaterThan(4 * power(endStart - 6, endStart));
  const tail = (durationInFrames - endStart) / 4;
  for (let i = 1; i < 4; i++) {
    const at = endStart + i * tail;
    expect(power(at, at + tail)).toBeLessThan(power(at - tail, at));
  }
});
