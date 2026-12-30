import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { linkManifest, packLink, tarballName } from "./pack.ts";
import { linkProvenanceFlag, verifiedLinkSource } from "./source.ts";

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

test("verifiedLinkSource and linkProvenanceFlag support workflow_call and workflow_dispatch on verified tags", () => {
  const sha = "b".repeat(40);
  for (const event of ["workflow_call", "workflow_dispatch"]) {
    const env = {
      GITHUB_EVENT_NAME: event,
      GITHUB_REPOSITORY: "hairyf/dsh-nsh",
      DEFAULT_BRANCH: "main",
      RELEASE_VERSION: "0.1.0-alpha.3",
      RELEASE_VISIBILITY: "public",
    };
    const calls: string[][] = [];
    const source = verifiedLinkSource(env, (...args) => {
      calls.push(args);
      return sha;
    });
    assert.deepEqual(source, { version: "0.1.0-alpha.3", distTag: "alpha" });
    assert.deepEqual(calls, [
      ["rev-parse", "refs/tags/v0.1.0-alpha.3^{commit}"],
      ["merge-base", "--is-ancestor", sha, "refs/remotes/origin/main"],
    ]);
    assert.equal(linkProvenanceFlag(env), "--provenance");
    assert.equal(
      linkProvenanceFlag({ ...env, RELEASE_VISIBILITY: "private" }),
      "--provenance=false",
    );
    assert.throws(() => linkProvenanceFlag({ ...env, RELEASE_VISIBILITY: "" }));
    assert.throws(() =>
      verifiedLinkSource(env, (cmd) => {
        if (cmd === "merge-base") throw new Error("not ancestor");
        return sha;
      }),
    );
  }
});
