import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkVersion, manifest, runners } from "../../../npm/tui/packages.mjs";

const { GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REF } = process.env;
assert.equal(GITHUB_EVENT_NAME, "push");
assert.equal(GITHUB_REPOSITORY, "hairyf/dsh-nsh");
assert.match(GITHUB_REF, /^refs\/tags\/v/);
const version = checkVersion(GITHUB_REF.slice("refs/tags/v".length));
const registry = "https://registry.npmjs.org/";
const dir = "dist/tui-npm";
const packages = [...Object.keys(runners), undefined].map((key) => manifest(version, key));
const files = packages.map(
  ({ name }) => `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`,
);
assert.deepEqual(readdirSync(dir).sort(), [...files].sort(), "Expected all seven npm tarballs");

// Inspect manifests without extracting or executing artifact contents. Never treat
// an auth error, network failure or conflicting release as an unpublished package.
const pending = [];
for (const [index, pkg] of packages.entries()) {
  const file = join(dir, files[index]);
  const json = execFileSync("tar", ["-xOzf", file, "package/package.json"], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(json), pkg, `Unexpected manifest in ${file}`);
  const spec = `${pkg.name}@${version}`;
  const response = await fetch(`${registry}${pkg.name.replace("/", "%2f")}/${version}`, {
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) {
    pending.push(file);
    continue;
  }
  assert(response.ok, `Registry check failed for ${spec}: ${response.status}`);
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const remote = await response.json();
  assert.equal(
    remote.dist.integrity,
    `sha512-${hash.digest("base64")}`,
    `Conflicting ${spec}; retry with original artifacts or bump the version`,
  );
  console.log(`Already published: ${spec}`);
}
for (const file of pending) {
  execFileSync(
    "npm",
    [
      "publish",
      file,
      "--registry",
      registry,
      "--access",
      "public",
      "--ignore-scripts",
      "--provenance",
    ],
    { stdio: "inherit" },
  );
}
