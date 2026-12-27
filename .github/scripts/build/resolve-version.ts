import { readFileSync } from "node:fs";

import { appVersion } from "../release/version.ts";

const version: unknown =
  process.env.VERSION || JSON.parse(readFileSync("nsh.json", "utf8")).version;
console.log(`version=${appVersion(version)}`);
