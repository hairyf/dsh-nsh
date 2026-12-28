import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopStart,
  durationInFrames,
  fps,
  sessionStart,
  terminalStart,
} from "../../src/timeline";
import { renderMusic, renderScore, terminalKeys, writeScore } from "./index";
import { excerpt } from "./recording";
import { click } from "./synth";

const music = renderMusic();
const rate = music.readUInt32LE(24);

test("a missing or corrupt soundtrack cannot replace an existing mix", async () => {
  const root = mkdtempSync(join(tmpdir(), "film-score-"));
  const output = Bun.file(join(root, "public/score.wav"));
  try {
    const previous = Buffer.from("existing mix");
    await Bun.write(output, previous);
    await expect(writeScore(root)).rejects.toThrow("Could not decode");
    await Bun.write(join(root, "recordings/film-music.mp3"), "not an MP3");
    await expect(writeScore(root)).rejects.toThrow("Could not decode");
    expect(previous.equals(await output.bytes())).toBe(true);
  } finally {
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
