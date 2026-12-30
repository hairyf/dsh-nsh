import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { checkVersion } from "../tui/packages.ts";
import { verifiedSource } from "../tui/source.ts";
import { packLink } from "./pack.ts";

const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, DRY_VERSION } = process.env;
assert(GITHUB_OUTPUT);
const version =
  GITHUB_EVENT_NAME === "workflow_dispatch" ? checkVersion(DRY_VERSION) : verifiedSource().version;
packLink("dist/link-npm", version);
appendFileSync(GITHUB_OUTPUT, `version=${version}\n`);
