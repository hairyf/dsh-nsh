import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, checkVersion, executable, pack, target } from "../../../npm/tui/packages.mjs";

export function packNative(out, version, bundle) {
  if (process.platform === "win32") {
    const runtime = join(import.meta.dirname, "../package-windows/runtime.ps1");
    execFileSync(
      "pwsh",
      [
        "-NoProfile",
        "-File",
        runtime,
        "-Arch",
        process.arch,
        "-Executable",
        join(bundle, executable),
      ],
      { stdio: "inherit" },
    );
  }
  return pack(out, version, bundle);
}

if (import.meta.main) {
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
    execFileSync(
      "nsh",
      ["package", entry, "--target", "tui", "--app-version", version, "-o", out],
      {
        stdio: "inherit",
      },
    );
  } finally {
    writeFileSync("nsh.json", original);
  }
  packNative("dist/tui-npm", version, join(out, app.name));
}
