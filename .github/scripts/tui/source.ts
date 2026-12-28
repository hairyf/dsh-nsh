import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkVersion } from "./packages.ts";

export function releaseSource(env: NodeJS.ProcessEnv) {
  assert(env.GITHUB_REF);
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  assert(env.GITHUB_REF.startsWith("refs/tags/v"), "Expected a version tag");
  const version = checkVersion(env.GITHUB_REF.slice("refs/tags/v".length));
  return { version, distTag: version.includes("-alpha.") ? "alpha" : "latest" };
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
  return source;
}
