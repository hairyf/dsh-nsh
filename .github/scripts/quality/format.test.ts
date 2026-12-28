import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { clientDifferences, firstOverlap, nativeJobs, renamedPaths } from "./format.ts";

test("select both sides of cross-host moves and every consumer of shared files", () => {
  const base = "a".repeat(40);
  const app = "client/app/app.tsx";
  const tui = "client/tui/app.tsx";
  const both = { app: true, tui: true, rust: false };
  assert.deepEqual(nativeJobs([app], base), { ...both, tui: false });
  assert.deepEqual(nativeJobs([tui, "docs/commands.md"], base), { ...both, app: false });
  assert.deepEqual(nativeJobs([app, tui], base), both);
  for (const path of [
    "client/shared/sessions.ts",
    "plugins/adapt/speech/actions.tsx",
    "client/inject/actions.ts",
    "plugins/registry/app.ts",
    "client/app/tests/sunset.test.png",
  ]) {
    assert.deepEqual(nativeJobs([path], base), both);
  }
  assert.deepEqual(
    nativeJobs([".github/README.md", "plugins/adapt/speech/tests/unit/guidance.test.ts"], base),
    {
      app: false,
      tui: false,
      rust: false,
    },
  );
});

test("native inputs, unknown paths and missing push ranges force full verification", () => {
  const full = { app: true, tui: true, rust: true };
  for (const path of [
    "server/src/runtime.rs",
    "plugins/registry/runtime.rs",
    "plugins/adapt/rewind/server/rewind.mjs",
    "runtime/agent-host/index.js",
    "plugins/internal/browser-agent/index.mjs",
    "nsh.lock",
    "new-input",
  ]) {
    assert.deepEqual(nativeJobs(["client/app/app.tsx", path], "a".repeat(40)), full);
  }
  assert.deepEqual(nativeJobs(["README.md"]), full);
  assert.deepEqual(nativeJobs([], "0".repeat(40)), full);
});

test("Oxfmt lists differences without mistaking diagnostics for paths", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quality-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.ts");
  writeFileSync(file, "const sample = 1;\n");
  assert.deepEqual(clientDifferences(file), []);
  writeFileSync(file, "const sample=1\n");
  assert.deepEqual(
    clientDifferences(file).map((path) => resolve(path)),
    [file],
  );
  writeFileSync(file, "const sample = ;\n");
  assert.throws(() => clientDifferences(file), /exited/);
});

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

test("compare moved files against their original paths, including edits to a rename", () => {
  const status = ["R100", "old/a.ts", "new/a.ts", "R089", "old/b.ts", "new/b.ts", ""].join("\0");
  assert.deepEqual(
    [...renamedPaths(status)],
    [
      ["new/a.ts", "old/a.ts"],
      ["new/b.ts", "old/b.ts"],
    ],
  );
  assert.equal(renamedPaths("").size, 0);
});
