import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { checkVersion } from "./packages.ts";

// Keep the TUI's alpha tags separate from the desktop v*.*.* workflow.
export function releaseSource(env: NodeJS.ProcessEnv) {
  assert(env.GITHUB_REF);
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  const match = /^refs\/tags\/(tui-v|v)(.+)$/.exec(env.GITHUB_REF);
  assert(match, "Expected vX.Y.Z or tui-vX.Y.Z-alpha.N");
  const version = checkVersion(match[2]);
  const alpha = version.includes("-alpha.");
  assert.equal(match[1], alpha ? "tui-v" : "v", "Wrong tag prefix for release channel");
  return { version, distTag: alpha ? "alpha" : "latest" };
}

export function verifiedSource() {
  const source = releaseSource(process.env);
  const { GITHUB_REF, DEFAULT_BRANCH, GITHUB_SHA } = process.env;
  assert(DEFAULT_BRANCH);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "HEAD"), GITHUB_SHA);
  assert.equal(git("rev-parse", `${GITHUB_REF}^{commit}`), GITHUB_SHA);
  git("merge-base", "--is-ancestor", "HEAD", `refs/remotes/origin/${DEFAULT_BRANCH}`);
  return source;
}
