import { expect, test } from "bun:test";
import { utterance, speechWavs } from "../../shared/voice-media";
import { reading, type ReaderPort } from "../../shared/voice-reader";

test("only the final cumulative transcript commits, once", () => {
  const speech = utterance();
  speech.result("你", false);
  speech.result("你好", true);
  expect(speech.end(true)).toBe("你好");
  speech.result("late", true);
  expect(speech.end(true)).toBe("");
});

test("abort, partial transcripts and recognition errors do not edit the draft", () => {
  for (const [final, success] of [[false, true], [true, false], [false, false]]) {
    const speech = utterance();
    speech.result("draft", final);
    expect(speech.end(success)).toBe("");
  }
});

test("PCM frames retain ordering across four-second native sound boundaries", () => {
  const [a, b] = [...speechWavs([btoa("\0".repeat(63998)), btoa("abcd")], 8000)];
  expect(a.length).toBe(64044);
  expect(Array.from(a.subarray(-2))).toEqual([97, 98]);
  expect(Array.from(b.subarray(44))).toEqual([99, 100]);
  const header = new DataView(b.buffer);
  expect(header.getUint32(4, true)).toBe(38);
  expect(header.getUint32(24, true)).toBe(8000);
  expect(header.getUint32(40, true)).toBe(2);
});

test("malformed or missing audio fails closed", () => {
  expect(() => [...speechWavs([], 16000)]).toThrow();
  expect(() => [...speechWavs(["YQ=="], 16000)]).toThrow();
  expect(() => [...speechWavs(["YWI="], 0)]).toThrow();
});

function harness() {
  const log: string[] = [];
  const clip = { duration: 60, play() { log.push("play"); }, stop() { log.push("stop"); }, dispose() { log.push("dispose"); } };
  const port: ReaderPort = {
    available: async () => true,
    plan: async () => ({ sampleRate: 16000, seq: 1, voice: "test", segments: [{ start: 0, end: 4 }, { start: 4, end: 9 }] }),
    async fetch(segment) { log.push(`fetch:${segment.start}`); return ["YWI="]; },
    cancel() { log.push("cancel"); },
    async load() { return clip; },
  };
  return { port, log, clip };
}

test("stop cuts playing clip immediately and prevents subsequent synthesis", async () => {
  const { port, log, clip } = harness();
  const player = reading(port);
  clip.play = () => { log.push("play"); queueMicrotask(player.stop); };
  await player.run();
  player.stop();
  expect(log).toEqual(["fetch:0", "play", "stop", "dispose", "cancel"]);
});

test("stop during native decoding disposes late sound without playing it", async () => {
  const { port, log, clip } = harness();
  const player = reading(port);
  port.load = async () => { player.stop(); return clip; };
  await player.run();
  expect(log).toEqual(["fetch:0", "cancel", "dispose"]);
});

test("stop during synthesis ignores late frames", async () => {
  const { port, log } = harness();
  const player = reading(port);
  port.fetch = async () => { player.stop(); return ["bad"]; };
  await player.run();
  expect(log).toEqual(["cancel"]);
});

test("playback indicators follow actual clips across segment boundaries", async () => {
  const {port,log,clip}=harness();
  clip.duration=0;
  port.playing=value=>log.push(value?"playing":"waiting");
  await reading(port).run();
  expect(log).toEqual(["fetch:0","play","playing","waiting","dispose","fetch:4","play","playing","waiting","dispose"]);
});
