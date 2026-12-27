import assert from "node:assert/strict";
import { test } from "node:test";
import { manifest } from "./packages.ts";
import { releaseSource } from "./source.ts";

const push = {
  GITHUB_EVENT_NAME: "push",
  GITHUB_REPOSITORY: "hairyf/dsh-nsh",
  GITHUB_REF: "refs/tags/tui-v0.1.0-alpha.1",
};

test("select the npm channel and pin every optional package to the same version", () => {
  for (const [ref, version, distTag] of [
    ["tui-v0.1.0-alpha.1", "0.1.0-alpha.1", "alpha"],
    ["v1.2.3", "1.2.3", "latest"],
  ]) {
    const source = releaseSource({ ...push, GITHUB_REF: `refs/tags/${ref}` });
    assert.deepEqual(source, { version, distTag });
    const cli = manifest(source.version);
    assert.equal(cli.version, version);
    assert("optionalDependencies" in cli);
    assert.deepEqual(Object.values(cli.optionalDependencies), Array(6).fill(version));
  }
});

test("reject manual dispatch, forks, branches, mixed channels and malformed versions", () => {
  assert.throws(() => releaseSource({ ...push, GITHUB_EVENT_NAME: "workflow_dispatch" }));
  assert.throws(() => releaseSource({ ...push, GITHUB_REPOSITORY: "fork/dsh-nsh" }));
  assert.throws(() => releaseSource({ ...push, GITHUB_REF: "refs/heads/tui-v0.1.0-alpha.1" }));
  for (const ref of [
    "v0.1.0-alpha.1",
    "tui-v0.1.0",
    "tui-v0.1.0-beta.1",
    "tui-v0.1.0-alpha",
    "tui-v0.1.0-alpha.01",
    "tui-v0.1.0-alpha.-1",
    "tui-v0.1.0-alpha.1+build",
    "tui-v0.1.0-alpha.9007199254740992",
    "tui-v0.1.0-alpha.1.1",
    "v01.2.3",
    "v1.2.3+meta",
    "v1.2",
    "v1.2.3\n",
  ]) {
    assert.throws(() => releaseSource({ ...push, GITHUB_REF: `refs/tags/${ref}` }), ref);
  }
});
