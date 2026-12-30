import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { manifest, runners, tarballName, workspace } from "./packages.ts";
import { renderReadme, tuiReadme } from "./readme.ts";
import { provenanceFlag, releaseSource, verifiedSource } from "./source.ts";

const push = {
  GITHUB_EVENT_NAME: "push",
  GITHUB_REPOSITORY: "hairyf/dsh-nsh",
  GITHUB_REF: "refs/tags/v0.1.0-alpha.1",
};

test("choose provenance only from the matching GitHub push payload", () => {
  const dir = mkdtempSync(join(tmpdir(), "tui-push-"));
  const path = join(dir, "event.json");
  const env = { ...push, GITHUB_EVENT_PATH: path };
  const repo = { full_name: push.GITHUB_REPOSITORY, owner: { login: "hairyf" }, name: "dsh-nsh" };
  const write = (repository: unknown) =>
    writeFileSync(path, JSON.stringify({ ref: push.GITHUB_REF, repository }));
  try {
    assert.throws(() => provenanceFlag(push));
    assert.throws(() => provenanceFlag(env));
    writeFileSync(path, "{");
    assert.throws(() => provenanceFlag(env));
    write({ ...repo, private: false });
    assert.equal(provenanceFlag(env), "--provenance");
    write({ ...repo, private: true });
    assert.equal(provenanceFlag(env), "--provenance=false");
    assert.throws(() => provenanceFlag({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch" }));
    assert.throws(() => provenanceFlag({ ...env, GITHUB_REF: "refs/tags/v1.2.3" }));
    assert.throws(() => provenanceFlag({ ...env, GITHUB_REPOSITORY: "fork/dsh-nsh" }));
    for (const invalid of [
      undefined,
      repo,
      { ...repo, private: "false" },
      { ...repo, private: null },
      { ...repo, private: 1 },
      { ...repo, private: true, owner: { login: "fork" } },
      { ...repo, private: true, name: "other" },
      { ...repo, private: true, full_name: "fork/dsh-nsh" },
    ]) {
      write(invalid);
      assert.throws(() => provenanceFlag(env));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TUI README mirrors the root README with remote links and images", () => {
  const readme = renderReadme();
  assert.equal(
    readFileSync(tuiReadme, "utf8").replaceAll("\r\n", "\n"),
    readme,
    "Run node .github/scripts/tui/readme.ts to sync packages/dsh-nsh/README.md",
  );
  for (const [_, url] of readme.matchAll(/(?:\b(?:href|src|srcset)=["']|\]\()([^"')\s]+)/g)) {
    assert.match(url, /^https:\/\//);
  }
});

test("only generate platform dependencies at pack time for supported runners", () => {
  assert.equal("optionalDependencies" in workspace, false);
  for (const key of ["", "linux-ia32", "linux-x64-musl", "toString"]) {
    assert.throws(() => manifest(workspace.version, key), /Unsupported platform/);
  }
});

test("select the npm channel and pin every optional package to the same version", () => {
  for (const [ref, version, distTag] of [
    ["v0.1.0-alpha.1", "0.1.0-alpha.1", "alpha"],
    ["v1.2.3", "1.2.3", "latest"],
  ]) {
    const source = releaseSource({ ...push, GITHUB_REF: `refs/tags/${ref}` });
    assert.deepEqual(source, { version, distTag });
    const cli = manifest(source.version);
    assert.equal(cli.version, version);
    assert.equal(cli.repository.directory, "packages/dsh-nsh");
    assert.equal("private" in cli, false);
    assert.equal("scripts" in cli, false);
    assert("optionalDependencies" in cli);
    assert.deepEqual(Object.values(cli.optionalDependencies), Array(6).fill(version));
    assert.equal(tarballName(cli), `dsh-nsh-${version}.tgz`);
    for (const key of Object.keys(runners)) {
      const native = manifest(version, key);
      assert("main" in native);
      assert.equal(native.name, `@dsh-nsh/${key}`);
      assert.equal(cli.optionalDependencies[native.name], version);
      assert.equal(native.version, version);
      assert.equal(native.repository.directory, "packages/dsh-nsh");
      assert.deepEqual(native.files, ["app"]);
      assert.equal("private" in native, false);
      assert.equal("scripts" in native, false);
      assert.deepEqual(native.libc, key.startsWith("linux-") ? ["glibc"] : undefined);
      assert.equal(tarballName(native), `dsh-nsh-${key}-${version}.tgz`);
    }
  }
});

test("reject manual dispatch, forks, branches, mixed channels and malformed versions", () => {
  assert.throws(() => releaseSource({ ...push, GITHUB_EVENT_NAME: "workflow_dispatch" }));
  assert.throws(() => releaseSource({ ...push, GITHUB_REPOSITORY: "fork/dsh-nsh" }));
  assert.throws(() => releaseSource({ ...push, GITHUB_REF: "refs/heads/tui-v0.1.0-alpha.1" }));
  for (const ref of [
    "tui-v0.1.0-alpha.1",
    "tui-v0.1.0",
    "tui-v0.1.0-beta.1",
    "tui-v0.1.0-alpha",
    "tui-v0.1.0-alpha.01",
    "tui-v0.1.0-alpha.-1",
    "tui-v0.1.0-alpha.1+build",
    "tui-v0.1.0-alpha.9007199254740992",
    "tui-v0.1.0-alpha.1.1",
    "tui-v0.1.0-alpha.1-retry.0",
    "tui-v0.1.0-alpha.1-retry.01",
    "tui-v0.1.0-alpha.1-retry.2",
    "tui-v0.1.0-alpha.1-retry.1-retry.1",
    "tui-v0.1.0-alpha.2-retry.1",
    "tui-v0.1.1-alpha.1-retry.1",
    "v0.1.0-alpha.1-retry.1",
    "v0.1.0-retry.1",
    "v01.2.3",
    "v1.2.3+meta",
    "v1.2",
    "v1.2.3\n",
  ]) {
    assert.throws(() => releaseSource({ ...push, GITHUB_REF: `refs/tags/${ref}` }), ref);
  }
});

test("verify the exact tag and default branch ancestry", () => {
  const env = { ...push, GITHUB_SHA: "a".repeat(40), DEFAULT_BRANCH: "main" };
  const calls: string[][] = [];
  verifiedSource(env, (...args) => {
    calls.push(args);
    return env.GITHUB_SHA;
  });
  assert.deepEqual(calls, [
    ["rev-parse", "HEAD"],
    ["rev-parse", env.GITHUB_REF + "^{commit}"],
    ["merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main"],
  ]);
  for (const ref of ["HEAD", env.GITHUB_REF + "^{commit}"])
    assert.throws(() => verifiedSource(env, (_, key) => (key === ref ? "bad" : env.GITHUB_SHA)));
});
