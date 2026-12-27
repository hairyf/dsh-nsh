import assert from "node:assert/strict";
import test from "node:test";
import { firstOverlap } from "./format.mjs";

test("new file and edits to a legacy file fail only on overlapping formatting hunks", () => {
  const formatting = "@@ -1,2 +1 @@\n@@ -12 +12,3 @@ fn main()";
  assert.equal(firstOverlap("@@ -0,0 +1,20 @@", formatting), 1);
  assert.equal(firstOverlap("@@ -3 +3 @@\n@@ -13 +13,2 @@", formatting), 13);
  assert.equal(firstOverlap("@@ -10 +10,2 @@\n@@ -15 +15 @@", formatting), undefined);
});

test("deletions add no lines; a missing separator touches its preceding line", () => {
  assert.equal(firstOverlap("@@ -1,2 +0,0 @@", "@@ -1 +1 @@"), undefined);
  assert.equal(firstOverlap("@@ -3 +3 @@", "@@ -4 +3,0 @@"), 3);
});
