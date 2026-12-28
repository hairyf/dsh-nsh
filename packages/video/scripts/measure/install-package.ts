// From packages/video, with Actions read access, download both artifacts from
// the same release build into one empty directory. gh unwraps the outer ZIPs.
// gh run download 52089165827 -R hairyf/dsh-nsh -n npm-tui-cli -D <dir>
// gh run download 52089165827 -R hairyf/dsh-nsh -n npm-tui-win32-x64 -D <dir>
// bun scripts/measure/install-package.ts <dir>
// Only the exact .tgz files count. No registry download, install or timing trial.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { manifest, tarballName } from "../../../../.github/scripts/tui/packages";
import { bundle, installPackage } from "../../recordings/metrics/tui-win32-x64.json";

assert.equal(process.argv.length, 3, "Expected the directory containing both npm tarballs");
assert.equal(installPackage.version, "0.1.0-alpha.1");
assert.equal(installPackage.version, bundle.version);

function inspect(platform?: string) {
  const pkg = manifest(installPackage.version, platform);
  const filename = tarballName(pkg);
  const path = resolve(process.argv[2], filename);
  // The old unscoped platform package has the same tarball filename. Check the
  // manifests, including launcher commands, scoped dependencies and OS/CPU.
  const json = execFileSync("tar", ["-xOzf", path, "package/package.json"], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(json), pkg, `Unexpected manifest in ${filename}`);
  const data = readFileSync(path);
  return {
    name: pkg.name,
    filename,
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
    integrity: `sha512-${createHash("sha512").update(data).digest("base64")}`,
  };
}

const launcher = inspect();
const platform = inspect("win32-x64");
const bytes = launcher.bytes + platform.bytes;
assert.deepEqual(launcher, installPackage.launcher);
assert.deepEqual(platform, installPackage.platform);
assert.equal(bytes, installPackage.bytes);
console.log(
  `${launcher.bytes} + ${platform.bytes} = ${bytes} bytes (${(bytes / 1e6).toFixed(1)} MB)`,
);
