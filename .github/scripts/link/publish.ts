import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readdirSync } from "node:fs";
import { join } from "node:path";
import { linkManifest, tarballName } from "./pack.ts";
import { linkProvenanceFlag, verifiedLinkSource } from "./source.ts";

const { version, distTag } = verifiedLinkSource();
const provenance = linkProvenanceFlag(process.env);
assert.equal(version, process.env.RELEASE_VERSION, "Build version does not match tag");
const registry = "https://registry.npmjs.org/";
const dir = "dist/link-npm";
const pkg = linkManifest(version);
const filename = tarballName(pkg);
assert.deepEqual(readdirSync(dir), [filename], "Expected single dsh-nsh-link npm tarball");

const file = join(dir, filename);
const json = execFileSync("tar", ["-xOzf", file, "package/package.json"], { encoding: "utf8" });
assert.deepEqual(JSON.parse(json), pkg, `Unexpected manifest in ${file}`);

const spec = `${pkg.name}@${version}`;
const response = await fetch(`${registry}${pkg.name.replace("/", "%2f")}/${version}`, {
  signal: AbortSignal.timeout(30000),
});
if (response.status === 404) {
  execFileSync(
    "npm",
    [
      "publish",
      file,
      "--registry",
      registry,
      "--tag",
      distTag,
      "--access",
      "public",
      "--ignore-scripts",
      provenance,
    ],
    { stdio: "inherit" },
  );
} else {
  assert(response.ok, `Registry check failed for ${spec}: ${response.status}`);
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const remote = (await response.json()) as { dist: { integrity: string } };
  assert.equal(
    remote.dist.integrity,
    `sha512-${hash.digest("base64")}`,
    `Conflicting ${spec}; retry with original artifacts or bump the version`,
  );
  console.log(`Already published: ${spec}`);
}
