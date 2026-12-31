import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = "plugins/verified";
const read = (path: string) => readFileSync(path, "utf8").trim();
const registry = join(directory, "verified.json");
const root = JSON.parse(read("nsh.json")).extensions.roots[0];
const revoked: string[] = JSON.parse(read(join(directory, "revoked.json")));
function publicKey(value: string) {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) throw Error("Invalid public key");
  return key;
}
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest();
function certificate(path: string, ids: Set<string>, release: string) {
  const signed = JSON.parse(read(path));
  const body = Buffer.from(signed.body, "base64");
  const key = publicKey(root);
  // NSH 0.11.1 certificate domain and exact byte framing (nsh-package/src/trust.rs and keys.rs).
  const message = Buffer.concat([Buffer.from("nsh-certificate-v1\0"), sha(body)]);
  const signer = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: key.toString("base64url") },
    format: "jwk",
  });
  if (
    signed.signer !== sha(key).toString("hex").slice(0, 16) ||
    !verify(null, message, signer, Buffer.from(signed.signature, "base64"))
  )
    throw Error("Invalid project signature: " + path);
  const cert = JSON.parse(body.toString());
  if (
    cert.format !== 1 ||
    cert.key !== release ||
    !Array.isArray(cert.apps) ||
    !cert.apps.length ||
    new Set(cert.apps).size !== cert.apps.length ||
    cert.apps.some((id: string) => !ids.has(id)) ||
    !Number.isSafeInteger(cert.notBefore) ||
    !Number.isSafeInteger(cert.notAfter) ||
    cert.notAfter <= cert.notBefore
  )
    throw Error("Invalid key, validity or scope: " + path);
  return new Set<string>(cert.apps);
}

publicKey(root);
if (!Array.isArray(revoked) || new Set(revoked).size !== revoked.length)
  throw Error("Expected unique revoked public keys");
for (const key of revoked) publicKey(key);
const entries: Record<string, { package: string; releaseKey: string; repository: string }> = {};
const packages = new Set<string>();
const ids = new Set<string>();
const keys = new Set<string>([root]);
for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
  a.name.localeCompare(b.name, "en"),
)) {
  const github = item.name;
  if (item.isFile() && ["verified.json", "revoked.json"].includes(github)) continue;
  if (!item.isDirectory() || github.length > 39 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(github))
    throw Error("Expected a lowercase GitHub account: " + github);
  const dir = join(directory, github);
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !["developer.json", "release.pub", "release.cert"].includes(file.name))
      throw Error("Unexpected entry in " + dir);
  }
  const record = JSON.parse(read(join(dir, "developer.json")));
  if (
    record.github !== github ||
    typeof record.name !== "string" ||
    !record.name.trim() ||
    !Array.isArray(record.plugins) ||
    !record.plugins.length
  )
    throw Error("Invalid developer record: " + github);
  const releaseKey = read(join(dir, "release.pub"));
  publicKey(releaseKey);
  if (keys.has(releaseKey)) throw Error("Release key already in use: " + github);
  keys.add(releaseKey);
  const requested = new Set<string>();
  for (const { id, name, repository, proof } of record.plugins) {
    if (
      typeof id !== "string" ||
      id.length > 200 ||
      id.startsWith("dev.dshnsh.") ||
      !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(id) ||
      ids.has(id)
    )
      throw Error("Duplicate or invalid extension ID: " + id);
    if (
      typeof name !== "string" ||
      name.length > 214 ||
      !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
      packages.has(name)
    )
      throw Error("Duplicate or invalid npm package: " + name);
    for (const url of [repository, proof]) {
      if (typeof url !== "string" || new URL(url).protocol !== "https:")
        throw Error("Expected HTTPS evidence: " + id);
    }
    packages.add(name);
    ids.add(id);
    requested.add(id);
  }
  const cert = join(dir, "release.cert");
  const approved = existsSync(cert) ? certificate(cert, requested, releaseKey) : new Set<string>();
  if (revoked.includes(releaseKey)) continue;
  for (const { id, name, repository } of record.plugins) {
    if (approved.has(id)) entries[id] = { package: name, releaseKey, repository };
    else console.log("Awaiting maintainer review:", id);
  }
}
const expected = JSON.stringify(entries, null, 2);
if (process.argv.includes("--write")) writeFileSync(registry, expected + "\n");
else if (read(registry).replaceAll("\r\n", "\n") !== expected)
  throw Error("Rebuild verified.json with bun scripts/check-verified.ts --write");
console.log(Object.keys(entries).length, "certified extensions,", revoked.length, "revoked keys");
