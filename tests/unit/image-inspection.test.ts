import { expect, test } from "bun:test";
import { geometry, initialView, inspect, levels, viewerBytes } from "../../apps/tui/prompt/image-inspection";

const source = { width: 800, height: 400 };
const port = { width: 400, height: 300 };

test("fit letterboxes, native resolution and zoom steps keep the center", () => {
  expect(geometry(initialView, source, port).style).toEqual({ left: 0, top: 50, width: 400, height: 200 });
  expect(levels).toEqual([0, 1, 2, 4, 8]);
  for (const level of [1, 2, 3, 4, 5]) {
    const frame = geometry(inspect(initialView, source, port, level), source, port);
    expect(frame.scale).toBe(levels[Math.min(level, 4)]);
    expect(frame.style.left + frame.style.width / 2).toBe(200);
  }
});

test("quarter-screen pan clamps at edges and fit clears it", () => {
  const one = inspect(initialView, source, port, 1);
  const moved = inspect(one, source, port, 1, 1, -1);
  expect(moved).toEqual({ level: 1, x: 100, y: -50 });
  const two = inspect(moved, source, port, 2);
  expect(two.x).toBe(100);
  expect(inspect(two, source, port, 2, 100, 100)).toEqual({ level: 2, x: 300, y: 125 });
  expect(inspect(two, source, port, 0)).toEqual(initialView);
  expect(geometry(moved, source, source).x).toBe(0);
});

test("only bounded inline raster data reaches the native decoder", () => {
  for (const bad of ["file:///tmp/a.png", "https://invalid/x", "C:\\a.png", "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,", "data:image/png;base64,AA=!", "data:image/png;base64," + "A".repeat(7_000_000)]) {
    expect(viewerBytes(bad)).toBeNull();
  }
  expect(viewerBytes("data:image/png;base64,iVBORw0KGgo=")).toEqual({ mediaType: "image/png", data: "iVBORw0KGgo=" });
});
