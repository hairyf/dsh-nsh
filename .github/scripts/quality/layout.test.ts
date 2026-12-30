import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

// Include new files during local migrations, but never walk ignored dependencies.
const files = new Set(
  execFileSync(
    "git",
    ["ls-files", "-coz", "--exclude-standard", "--", ".github", "packages/dsh-nsh", "npm/tui"],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter((file) => file && existsSync(file)),
);

test("CI helpers and tests belong in .github/scripts/<area> as TypeScript", () => {
  const misplaced = [...files].filter((file) => {
    if (file.startsWith(".github/scripts/"))
      return !/^\.github\/scripts\/[^/]+\/[^/]+\.ts$/.test(file);
    // The public npm launcher is runtime code, not a CI helper.
    return (
      file !== "packages/dsh-nsh/bin/index.js" && /\.(?:[cm]?[jt]s|sh|bash|ps1|py)$/i.test(file)
    );
  });
  assert.deepEqual(misplaced, []);
});

test("workflows and actions reference existing CI scripts and discover all tests", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.ok(ci.includes("node --test '.github/scripts/**/*.test.ts'"));
  for (const file of files) {
    if (!/\.(?:ya?ml|ts)$/.test(file) && file !== "packages/dsh-nsh/package.json") continue;
    const source = readFileSync(file, "utf8").replaceAll("\\", "/");
    assert.doesNotMatch(
      source,
      /(?:\.github\/actions|\.\.\/actions|GITHUB_ACTION_PATH|(?:npm\/tui|packages\/dsh-nsh))\/(?!bin\/index\.js\b)[\w./-]+\.(?:[cm]?[jt]s|sh|ps1)\b/i,
      file,
    );
    for (const [path] of source.matchAll(/\.github\/scripts\/[\w./-]+\.(?:[cm]?[jt]s|sh|ps1)\b/g)) {
      assert.ok(files.has(path), `${file} references missing script ${path}`);
    }
  }
});
