import assert from "node:assert/strict";
import test from "node:test";
import { mobileBuild, verifyMobileTag } from "./mobile.ts";

test("the first App alpha precedes the unchanged stable 0.1.0 build", () => {
  assert.equal(mobileBuild("0.1.0-alpha.1"), 1);
  assert.equal(mobileBuild("0.1.0"), 1001);
});

test("mobile release jobs require the exact App tag and a permitted event", () => {
  for (const [version, tag] of [
    ["0.1.0-alpha.1", "app-v0.1.0-alpha.1"],
    ["0.1.0", "v0.1.0"],
  ]) {
    const env = {
      GITHUB_REF_TYPE: "tag",
      GITHUB_REF: `refs/tags/${tag}`,
      GITHUB_EVENT_NAME: "push",
    };
    verifyMobileTag(env, version);
    verifyMobileTag({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch" }, version);
    for (const changed of [
      { GITHUB_EVENT_NAME: "pull_request" },
      { GITHUB_REF_TYPE: "branch" },
      { GITHUB_REF: `refs/heads/${tag}` },
      { GITHUB_REF: `refs/tags/tui-v${version}` },
      { GITHUB_REF: "refs/tags/v0.1.0-alpha.1" },
      { GITHUB_REF: "refs/tags/app-v0.1.0" },
      { GITHUB_REF: "refs/tags/app-v0.1.0-alpha.2" },
      { GITHUB_REF: `refs/tags/${tag.toUpperCase()}` },
    ])
      assert.throws(() => verifyMobileTag({ ...env, ...changed }, version));
  }
});

test("mobile build numbers are positive and monotonic across component rollovers", () => {
  assert.equal(mobileBuild("0.0.0"), 1);
  assert.equal(mobileBuild("1.2.3"), 1_002_004);
  assert.equal(mobileBuild("1.2.999") + 1, mobileBuild("1.3.0"));
  assert.equal(mobileBuild("1.999.999") + 1, mobileBuild("2.0.0"));
  assert.equal(mobileBuild("2099.999.999"), 2_100_000_000);
});

test("mobile versions reject non-canonical numbers and overflow", () => {
  for (const version of [
    "",
    "v1.2.3",
    "01.2.3",
    "1.02.3",
    "1.2.03",
    "1.2",
    "1.2.3.4",
    "1.2.-3",
    "1.2.3-rc",
    "0.1.0-alpha.2",
    "0.1.0-alpha.01",
    "0.1.0-alpha.1+build",
    "0.1.0-alpha.1\n",
    "0.1.1-alpha.1",
    "1.2.3+build",
    " 1.2.3",
    "1.2.3\n",
  ]) {
    assert.throws(() => mobileBuild(version), /bare App version/);
  }
  for (const version of ["0.1000.0", "0.0.1000", "2100.0.0", `${"9".repeat(400)}.0.0`]) {
    assert.throws(() => mobileBuild(version), /out of range/);
  }
});
