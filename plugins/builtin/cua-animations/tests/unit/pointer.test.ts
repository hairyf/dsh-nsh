import { expect, test } from "bun:test";
import { parsePointerCue, pointerTimeline, type PointerCue } from "../../shared/pointer";

const click: PointerCue = {
  sequence: 1,
  startedAt: 400,
  reducedMotion: false,
  fromX: -10,
  fromY: 0,
  x: 100,
  y: 40,
  toX: 100,
  toY: 40,
  travelMs: 300,
  clicks: 1,
  dragMs: 0,
  holdMs: 0,
};

test("accept only complete animator snapshots with finite coordinates and valid times", () => {
  expect(parsePointerCue(click)).toEqual(click);
  for (const change of [
    { sequence: 0 },
    { sequence: 1.5 },
    { clicks: -1 },
    { clicks: 0.1 },
    { reducedMotion: 1 },
    { fromX: Infinity },
    { y: NaN },
    { startedAt: -1 },
    { travelMs: -1 },
    { holdMs: -1 },
    { dragMs: NaN },
    { toY: undefined },
    { extra: true },
  ])
    expect(parsePointerCue({ ...click, ...change })).toBeNull();
  expect(parsePointerCue(null)).toBeNull();
  expect(parsePointerCue({})).toBeNull();
});

test("finish after the last ripple or release, including long holds and the second press", () => {
  expect(pointerTimeline({ ...click, clicks: 0 }).end).toBe(300);
  expect(pointerTimeline(click).end).toBe(375 + 680);
  expect(pointerTimeline({ ...click, holdMs: 5000 }).end).toBe(375 + 5000 + 170);
  const double = pointerTimeline({ ...click, holdMs: 800, clicks: 2 });
  expect(double.second).toBe(375 + 800 + 60 + 58.5);
  expect(double.end).toBe(double.second + 800 + 170);
});

test("drag grips for 200ms before a minimum 60ms slide, or jumps with a 260ms static trace", () => {
  const drag = { ...click, toX: 80, dragMs: 40 };
  const move = pointerTimeline(drag);
  expect(move.slideStart).toBe(375 + 200);
  expect(move.release).toBe(move.slideStart + 60);
  const still = pointerTimeline({ ...drag, reducedMotion: true });
  expect(still.slideStart).toBe(200);
  expect(still.end).toBe(460);
  expect(pointerTimeline({ ...click, reducedMotion: true }).end).toBe(200);
});
