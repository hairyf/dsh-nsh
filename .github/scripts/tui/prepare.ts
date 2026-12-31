import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { verifiedLinkSource } from "../link/source.ts";
import { checkVersion, pack, runners } from "./packages.ts";

const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, DRY_VERSION, PUBLISH } = process.env;
assert(GITHUB_OUTPUT);
const dryRun = GITHUB_EVENT_NAME === "workflow_dispatch" && PUBLISH !== "true";
const version = dryRun ? checkVersion(DRY_VERSION) : verifiedLinkSource().version;
const sha = dryRun
  ? ""
  : execFileSync("git", ["rev-parse", `refs/tags/v${version}^{commit}`], {
      encoding: "utf8",
    }).trim();
const include = Object.entries(runners).map(([target, runner]) => ({
  target,
  runner: target === "darwin-arm64" ? "macos-26" : runner,
}));
pack("dist/tui-npm", version);
appendFileSync(
  GITHUB_OUTPUT,
  `version=${version}\nsha=${sha}\nmatrix=${JSON.stringify({ include })}\n`,
);
