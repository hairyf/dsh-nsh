import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runners } from "../tui/packages.ts";
import { artifactFiles, groups, matrix, missingTargets, valid } from "./draft.ts";
const version = "0.1.0-alpha.2";
const all = groups(version);
const complete = new Set([...all.values()].flat());
test("single-artifact recovery handles flat downloads and rejects partial or mixed groups", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dnsh-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [id, files] of all) {
    const dir = join(root, id);
    mkdirSync(dir);
    const paths = files.map((name) => join(dir, name));
    writeFileSync(paths[0], "test");
    if (paths.length > 1) assert.throws(() => artifactFiles(version, dir));
    for (const path of paths.slice(1)) writeFileSync(path, "test");
    assert.deepEqual(artifactFiles(version, dir), paths);
  }
  assert.equal(artifactFiles(version, root).length, complete.size);
  writeFileSync(join(root, "unexpected"), "test");
  assert.throws(() => artifactFiles(version, root));
});
test("the draft accepts a complete set and resumes a missing platform or archive independently", () => {
  assert.equal(complete.size, 22);
  assert.deepEqual(missingTargets(version, complete), []);
  assert.equal(matrix(version, new Set()).include.length, 10);
  for (const [group, names] of all) {
    for (const file of names) {
      const partial = new Set(complete);
      partial.delete(file);
      assert.deepEqual(missingTargets(version, partial), [group.replace(/^update-/, "standard-")]);
    }
  }
});
test("a cancelled desktop build and pending mobile builds do not rebuild other installers", () => {
  const partial = new Set(complete);
  for (const key of ["mobile-ios", "mobile-android", "standard-macos-arm64"])
    partial.delete(all.get(key)![0]);
  const plan = matrix(version, partial);
  assert(plan.android && plan.ios);
  assert.deepEqual(
    plan.include.map((row) => row.runner),
    [runners["darwin-arm64"]],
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
