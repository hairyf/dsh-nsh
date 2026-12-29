import assert from "node:assert/strict";
import { test } from "bun:test";
import { detailGeometry, overviewMode } from "../../app/shell/detail-geometry.ts";

test("Overview chooses a popup, a reserved column or free gutter from the measured conversation", () => {
  assert.equal(overviewMode(1135, 1560), "popup");
  assert.equal(overviewMode(1136, 1560), "beside");
  assert.equal(overviewMode(1147, 1560, "popup"), "popup");
  assert.equal(overviewMode(1148, 1560, "popup"), "beside");
  assert.equal(overviewMode(1491, 1920), "beside");
  assert.equal(overviewMode(1492, 1920), "gutter");
  assert.equal(overviewMode(1500, 1920, "beside"), "beside");
  assert.equal(overviewMode(1504, 1920, "beside"), "gutter");
  assert.equal(overviewMode(1400, 3840), "popup");
});

function resolve(width, options = {}) {
  return detailGeometry({
    width,
    height: 800,
    inner: width,
    sidebar: 284,
    desktop: true,
    ...options,
  });
}

test("desktop panel uses the remaining workspace, including a folded rail", () => {
  assert.deepEqual(resolve(1280), { mode: "panel", size: 360, rail: false });
  assert.equal(resolve(1280, { sidebar: 68 }).size, 364);
  assert.equal(resolve(1920).size, 420);
  assert.equal(resolve(916).size, 300);
  assert.equal(resolve(915).mode, "sheet");
  assert.equal(resolve(916, { inner: 915 }).mode, "sheet");
  assert.equal(resolve(1083, { sidebar: 68 }).mode, "panel");
});

test("desktop panels never force a rail and always leave space for chat", () => {
  for (const sidebar of [68, 232, 284, 400]) {
    for (let width = 632; width <= 1920; width++) {
      const shown = resolve(width, { sidebar });
      assert.equal(shown.rail, false);
      if (shown.mode !== "panel") continue;
      assert.ok(shown.size >= 300 && shown.size <= 420);
      assert.ok(width - (width < 900 ? 0 : sidebar) - shown.size >= 332);
    }
  }
});

test("narrow desktop windows retain the detail sheet or compact page", () => {
  assert.equal(resolve(899, { sidebar: 68 }).mode, "panel");
  assert.equal(resolve(900, { sidebar: 68 }).mode, "panel");
  assert.equal(resolve(720).mode, "panel");
  assert.equal(resolve(631).mode, "sheet");
  assert.equal(resolve(390).mode, "page");
  assert.equal(resolve(1280, { height: 479 }).mode, "page");
});

test("mobile details stay in the same drawer on phones, tablets and rotation", () => {
  for (const [width, height] of [
    [320, 640],
    [844, 390],
    [720, 800],
    [1024, 768],
    [1280, 920],
  ]) {
    assert.deepEqual(resolve(width, { desktop: false, height }), {
      mode: "drawer",
      size: 0,
      rail: false,
    });
  }
});
