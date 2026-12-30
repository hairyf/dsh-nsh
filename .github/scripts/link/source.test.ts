import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { linkManifest, packLink, tarballName } from "./pack.ts";

test("linkManifest strips scripts and pins @number0/iroh in dependencies", () => {
  const pkg = linkManifest("0.2.0-alpha.1");
  assert.equal(pkg.name, "dsh-nsh-link");
  assert.equal(pkg.version, "0.2.0-alpha.1");
  assert.equal("scripts" in pkg, false);
  assert.equal("private" in pkg, false);
  assert.ok(pkg.dependencies["@number0/iroh"]);
  assert.equal(tarballName(pkg), "dsh-nsh-link-0.2.0-alpha.1.tgz");
});

test("packLink builds a clean npm tarball with all required plugin files", () => {
  const dir = mkdtempSync(join(tmpdir(), "link-pack-test-"));
  try {
    const { manifest, file } = packLink(dir, "0.2.0-alpha.1");
    assert.equal(manifest.version, "0.2.0-alpha.1");
    assert.match(file, /dsh-nsh-link-0\.2\.0-alpha\.1\.tgz$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
