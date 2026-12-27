import assert from "node:assert/strict";
import test from "node:test";
import { appTag, appVersion, isAppAlpha, nativeVersion } from "./version.ts";

test("stable App releases preserve canonical versions and v tags", () => {
  for (const version of ["0.0.0", "0.1.0", "10.20.300"]) {
    assert.equal(appVersion(version), version);
    assert.equal(appTag(version), `v${version}`);
    assert.equal(nativeVersion(version), version);
    assert.equal(isAppAlpha(version), false);
  }
});

test("the approved App alpha uses its own tag and a numeric native version", () => {
  const version = "0.1.0-alpha.1";
  assert.equal(appVersion(version), version);
  assert.equal(appTag(version), "app-v0.1.0-alpha.1");
  assert.equal(nativeVersion(version), "0.1.0");
  assert.equal(isAppAlpha(version), true);
});

test("every App version helper rejects malformed versions, tags and other prereleases", () => {
  for (const value of [null, undefined, 0, false, {}, ["0.1.0"]])
    assert.throws(() => appVersion(value));
  for (const version of [
    "",
    "1.0",
    "1.0.0.0",
    "01.2.3",
    "1.02.3",
    "1.2.03",
    " 0.1.0",
    "0.1.0\n",
    "1.0.0+build",
    "0.1.0-alpha.2",
    "0.1.0-alpha.01",
    "1.0.0-alpha.1",
    "0.1.0-beta.1",
    "0.1.0-alpha.1\nfoo=bad",
    "v0.1.0",
    "app-v0.1.0-alpha.1",
    "tui-v0.1.0-alpha.1",
    "refs/tags/v1.2.3",
  ]) {
    for (const helper of [appVersion, appTag, nativeVersion, isAppAlpha]) {
      assert.throws(() => helper(version));
    }
  }
});
