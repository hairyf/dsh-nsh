import assert from "node:assert/strict";
import test from "node:test";
import { groups, matrix, missingTargets, valid } from "./draft.ts";
const version = "0.1.0-alpha.2";
const all = groups(version);
const complete = new Set([...all.values()].flat());
test("the draft accepts a complete set and resumes a missing platform or archive independently", () => {
  assert.equal(complete.size, 28);
  assert.deepEqual(missingTargets(version, complete), []);
  assert.equal(matrix(version, new Set()).include.length, 16);
  for (const [group, names] of all) {
    for (const file of names) {
      const partial = new Set(complete);
      partial.delete(file);
      assert.deepEqual(missingTargets(version, partial), [group.replace(/^update-/, "standard-")]);
    }
  }
});
test("a cancelled TUI build and pending mobile builds do not rebuild desktop installers", () => {
  const partial = new Set(complete);
  for (const key of ["mobile-ios", "mobile-android", "dnsh-darwin-arm64"])
    partial.delete(all.get(key)![0]);
  const plan = matrix(version, partial);
  assert(plan.android && plan.ios);
  assert.deepEqual(
    plan.include.map((row) => row.runner),
    ["macos-26"],
  );
});
test("only finished assets with size and digest count", () => {
  const asset = {
    id: 1,
    name: "test",
    state: "uploaded",
    size: 2,
    digest: "sha256:" + "1".repeat(64),
  };
  assert(valid(asset));
  for (const invalid of [{ size: 0 }, { state: "starter" }, { digest: "" }])
    assert(!valid({ ...asset, ...invalid }));
});
