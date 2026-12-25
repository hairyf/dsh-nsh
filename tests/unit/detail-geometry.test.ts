import assert from "node:assert/strict";
import { test } from "bun:test";
import { detailGeometry } from "../../apps/app/layout/detail-geometry.ts";

function resolve(width, options = {}) {
  return detailGeometry({ width, height: 800, inner: width, sidebar: 284, railWidth: 68, desktop: true, open: true, ...options });
}

test("desktop panel uses the remaining workspace, including a folded rail", () => {
  assert.deepEqual(resolve(1280), { mode: "panel", size: 360, rail: false });
  assert.equal(resolve(1280, { sidebar: 68 }).size, 364);
  assert.equal(resolve(1920).size, 420);
  assert.equal(resolve(1084).size, 320);
  assert.equal(resolve(1083).mode, "sheet");
  assert.equal(resolve(1084, { inner: 1083 }).mode, "sheet");
  assert.equal(resolve(1083, { sidebar: 68 }).mode, "panel");
});

test("folding never changes the desktop workspace or reflows the outgoing page", () => {
  for (const sidebar of [68, 232, 284, 400]) {
    for (let width = 840; width <= 1920; width++) {
      const shown = resolve(width, { sidebar });
      assert.deepEqual(resolve(width, { sidebar, open: false }), shown);
      assert.equal(shown.rail, false);
      if (shown.mode !== "panel") continue;
      assert.ok(shown.size >= 320 && shown.size <= 420);
      assert.ok(width - sidebar - shown.size >= 480);
    }
  }
});

test("narrow windows retain the detail sheet or compact page", () => {
  for (const desktop of [true, false]) {
    assert.equal(resolve(720, { desktop }).mode, "sheet");
    assert.equal(resolve(390, { desktop }).mode, "page");
    assert.equal(resolve(1280, { desktop, height: 479 }).mode, "page");
  }
  const tablet = resolve(1024, { desktop: false });
  assert.deepEqual(tablet, { mode: "panel", size: 360, rail: true });
  assert.deepEqual(resolve(1024, { desktop: false, open: false }), { ...tablet, rail: false });
});
