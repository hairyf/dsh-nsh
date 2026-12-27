import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkVersion } from "./packages.ts";

const originalRef = "refs/tags/tui-v0.1.0-alpha.1";
const originalCommit = "4d4eb192250c2de0d0e7aae31513ed1885a54be6";
const retryRef = `${originalRef}-retry.1`;

// Keep the TUI's alpha tags separate from the desktop v*.*.* workflow.
export function releaseSource(env: NodeJS.ProcessEnv) {
  assert(env.GITHUB_REF);
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  // Only the npm version is shared. Git must verify the actual triggering ref.
  const versionRef = env.GITHUB_REF === retryRef ? originalRef : env.GITHUB_REF;
  const match = /^refs\/tags\/(tui-v|v)(.+)$/.exec(versionRef);
  assert(match, "Expected vX.Y.Z or tui-vX.Y.Z-alpha.N");
  const version = checkVersion(match[2]);
  const alpha = version.includes("-alpha.");
  assert.equal(match[1], alpha ? "tui-v" : "v", "Wrong tag prefix for release channel");
  return { version, distTag: alpha ? "alpha" : "latest" };
}

// npm supports OIDC for both repository types, but provenance only for public sources.
export function provenanceFlag(env: NodeJS.ProcessEnv) {
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  assert(env.GITHUB_EVENT_PATH && env.GITHUB_REF);
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  assert.equal(event.ref, env.GITHUB_REF);
  const repo = event.repository;
  assert.equal(repo.full_name, env.GITHUB_REPOSITORY);
  assert.equal(repo.owner?.login, "hairyf");
  assert.equal(repo.name, "dsh-nsh");
  assert.equal(typeof repo.private, "boolean", "Missing or invalid repository.private");
  return repo.private ? "--provenance=false" : "--provenance";
}

const runGit = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

export function verifiedSource(env: NodeJS.ProcessEnv = process.env, git = runGit) {
  const source = releaseSource(env);
  const { GITHUB_REF, DEFAULT_BRANCH, GITHUB_SHA } = env;
  assert(DEFAULT_BRANCH);
  assert.equal(git("rev-parse", "HEAD"), GITHUB_SHA);
  assert.equal(git("rev-parse", `${GITHUB_REF}^{commit}`), GITHUB_SHA);
  git("merge-base", "--is-ancestor", "HEAD", `refs/remotes/origin/${DEFAULT_BRANCH}`);
  if (GITHUB_REF === retryRef) {
    assert.equal(git("rev-parse", `${originalRef}^{commit}`), originalCommit, "Original tag moved");
    assert.notEqual(GITHUB_SHA, originalCommit, "Retry requires a newer commit");
    git("merge-base", "--is-ancestor", originalCommit, "HEAD");
  }
  return source;
}
