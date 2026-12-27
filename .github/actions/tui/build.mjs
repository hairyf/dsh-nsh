import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, checkVersion, pack, target } from "../../../npm/tui/packages.mjs";

const version = checkVersion(process.argv[2]);
assert.equal(process.argv[3], target, "Runner does not match npm platform");
assert(app.dependencies["dsh-native"]?.path, "Expected the native Rust backend");
const out = "dist/tui-native";
const entry = "client/tui/app.tsx";
// NSH 0.11 config_dir_of only loads an ancestor's release metadata if its
// declared entry matches the CLI argument. Preserve the rest of the manifest.
const original = readFileSync("nsh.json");
try {
  writeFileSync("nsh.json", JSON.stringify({ ...app, entry }));
  execFileSync("nsh", ["package", entry, "--target", "tui", "--app-version", version, "-o", out], {
    stdio: "inherit",
  });
} finally {
  writeFileSync("nsh.json", original);
}
pack("dist/tui-npm", version, join(out, app.name));
