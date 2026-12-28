import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { appTag, isAppAlpha } from "./version.ts";

export function verifyMobileTag(env: NodeJS.ProcessEnv, version: string) {
  if (env.RELEASE_SHA && env.GITHUB_REF === "refs/heads/main") {
    assert(env.GITHUB_EVENT_NAME === "push" || env.GITHUB_EVENT_NAME === "workflow_dispatch");
    const ref = "refs/tags/" + appTag(version) + "^{commit}";
    assert.equal(
      execFileSync("git", ["rev-parse", ref], { encoding: "utf8" }).trim(),
      env.RELEASE_SHA,
    );
    return;
  }
  assert.equal(env.GITHUB_REF_TYPE, "tag");
  assert.equal(
    env.GITHUB_REF,
    `refs/tags/${appTag(version)}`,
    "Expected the matching App release tag",
  );
  assert(env.GITHUB_EVENT_NAME === "push" || env.GITHUB_EVENT_NAME === "workflow_dispatch");
}

// Android versionCode and iOS CFBundleVersion must advance together.
export function mobileBuild(version: string): number {
  // Our first ever build is 0.1.0-alpha.1. Reserve 1001 for stable 0.1.0.
  if (isAppAlpha(version)) return Number(version.split(".").at(-1));
  const [major, minor, patch] = version.split(".").map(Number);
  const build = major * 1_000_000 + minor * 1_000 + patch + 1;
  if (minor > 999 || patch > 999 || build > 2_100_000_000) {
    throw new Error("Mobile build out of range: minor/patch <= 999 and build <= 2100000000");
  }
  return build;
}
