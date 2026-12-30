import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { checkVersion } from "../tui/packages.ts";
import { packLink } from "./pack.ts";
import { verifiedLinkSource } from "./source.ts";

const { GITHUB_EVENT_NAME, GITHUB_OUTPUT, DRY_VERSION, PUBLISH } = process.env;
assert(GITHUB_OUTPUT);
const version =
  GITHUB_EVENT_NAME === "workflow_dispatch" && PUBLISH !== "true"
    ? checkVersion(DRY_VERSION)
    : verifiedLinkSource().version;
packLink("dist/link-npm", version);
appendFileSync(GITHUB_OUTPUT, `version=${version}\n`);
