import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { checkVersion, pack, runners } from "./packages.ts";
import { verifiedSource } from "./source.ts";

const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, DRY_VERSION } = process.env;
assert(GITHUB_OUTPUT);
const version =
  GITHUB_EVENT_NAME === "workflow_dispatch" ? checkVersion(DRY_VERSION) : verifiedSource().version;
const include = Object.entries(runners).map(([target, runner]) => ({ target, runner }));
pack("dist/tui-npm", version);
appendFileSync(GITHUB_OUTPUT, `version=${version}\nmatrix=${JSON.stringify({ include })}\n`);
