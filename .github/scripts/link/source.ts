import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { checkVersion } from "../tui/packages.ts";
import { provenanceFlag, verifiedSource } from "../tui/source.ts";

const runGit = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

export function verifiedLinkSource(env: NodeJS.ProcessEnv = process.env, git = runGit) {
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  const { GITHUB_EVENT_NAME, DEFAULT_BRANCH } = env;
  assert(DEFAULT_BRANCH);
  if (GITHUB_EVENT_NAME === "push") {
    return verifiedSource(env, git);
  }
  assert(
    GITHUB_EVENT_NAME === "workflow_dispatch" || GITHUB_EVENT_NAME === "workflow_call",
    `Unsupported event: ${GITHUB_EVENT_NAME}`,
  );
  const version = checkVersion(env.RELEASE_VERSION);
  const tag = `refs/tags/v${version}`;
  const head = git("rev-parse", "HEAD");
  assert.equal(head, git("rev-parse", `${tag}^{commit}`), `HEAD does not match ${tag}`);
  git("merge-base", "--is-ancestor", "HEAD", `refs/remotes/origin/${DEFAULT_BRANCH}`);
  return { version, distTag: version.includes("-alpha.") ? "alpha" : "latest" };
}

export function linkProvenanceFlag(env: NodeJS.ProcessEnv = process.env) {
  assert.equal(env.GITHUB_REPOSITORY, "hairyf/dsh-nsh");
  if (env.GITHUB_EVENT_NAME === "push") {
    return provenanceFlag(env);
  }
  assert(
    env.GITHUB_EVENT_NAME === "workflow_dispatch" || env.GITHUB_EVENT_NAME === "workflow_call",
    `Unsupported event: ${env.GITHUB_EVENT_NAME}`,
  );
  if (env.RELEASE_VISIBILITY === "public") return "--provenance";
  if (env.RELEASE_VISIBILITY === "private") return "--provenance=false";
  throw new Error(`Missing or invalid RELEASE_VISIBILITY: ${env.RELEASE_VISIBILITY}`);
}
