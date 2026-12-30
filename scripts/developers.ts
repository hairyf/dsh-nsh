import { createHash, createPublicKey, verify } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

const directory = "plugins/developers";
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
function certificate(path: string, id: string, release: string) {
  const signed = JSON.parse(read(path));
  const body = Buffer.from(signed.body, "base64");
  const key = publicKey(root);
  // NSH 0.11.1 certificate domain and exact byte framing (nsh-package/src/keys.rs).
  const message = Buffer.concat([Buffer.from("nsh-certificate-v1\0"), sha(body)]);
  const signer = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: key.toString("base64url") },
    format: "jwk",
  });
  if (
    signed.signer !== sha(key).toString("hex").slice(0, 16) ||
    !verify(null, message, signer, Buffer.from(signed.signature, "base64"))
  )
    throw Error("Invalid project signature: " + id);
  const cert = JSON.parse(body.toString());
  if (
    cert.format !== 1 ||
    cert.key !== release ||
    !Array.isArray(cert.apps) ||
    cert.apps.length !== 1 ||
    cert.apps[0] !== id ||
    !Number.isSafeInteger(cert.notBefore) ||
    !Number.isSafeInteger(cert.notAfter) ||
    cert.notAfter <= cert.notBefore
  )
    throw Error("Invalid key, validity or scope: " + id);
}
const [command = "check", target, secret] = process.argv.slice(2);
if (!["check", "issue", "sync"].includes(command))
  throw Error("Use check, sync or issue <id> <offline-root.secret>");
publicKey(root);
if (!Array.isArray(revoked) || new Set(revoked).size !== revoked.length)
  throw Error("Expected unique revoked public keys");
for (const key of revoked) publicKey(key);
const entries: Record<string, { package: string; releaseKey: string; repository: string }> = {};
const packages = new Set<string>();
let issued = false;
for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
  a.name.localeCompare(b.name, "en"),
)) {
  const id = item.name;
  if (item.isFile() && ["verified.json", "README.md", "revoked.json"].includes(id)) continue;
  if (
    !item.isDirectory() ||
    !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(id) ||
    id.length > 200 ||
    id.startsWith("dev.dshnsh.")
  )
    throw Error("Invalid application directory: " + id);
  const dir = join(directory, id);
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !["developer.json", "release.pub", "release.cert"].includes(file.name))
      throw Error("Unexpected entry in " + dir);
  }
  const record = JSON.parse(read(join(dir, "developer.json")));
  if (
    record.id !== id ||
    typeof record.package !== "string" ||
    record.package.length > 214 ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(record.package) ||
    packages.has(record.package)
  )
    throw Error("Duplicate or invalid npm identity: " + id);
  packages.add(record.package);
  for (const url of [record.repository, record.proof])
    if (new URL(url).protocol !== "https:") throw Error("Expected HTTPS evidence: " + id);
  const keyPath = join(dir, "release.pub");
  const releaseKey = read(keyPath);
  publicKey(releaseKey);
  if (releaseKey === root) throw Error("Use a separate release key");
  const cert = join(dir, "release.cert");
  if (command === "issue" && target === id) {
    if (!secret || !secret.endsWith(".secret") || revoked.includes(releaseKey) || existsSync(cert))
      throw Error("Check offline signing key, revocation and existing certificate");
    const key = realpathSync(secret);
    const fromRepo = relative(realpathSync("."), key);
    if (!fromRepo.startsWith(".." + sep) && !isAbsolute(fromRepo))
      throw Error("Keep the signing key outside the repository");
    const staging = mkdtempSync(join(dir, ".issue-"));
    try {
      const file = join(staging, "release.cert");
      const result = Bun.spawnSync(
        [
          "nsh",
          "certify",
          "--root",
          key,
          "--key",
          keyPath,
          "--apps",
          id,
          "--days",
          "365",
          "-o",
          file,
        ],
        { stdout: "inherit", stderr: "inherit" },
      );
      if (!result.success) throw Error("Certification failed");
      certificate(file, id, releaseKey);
      renameSync(file, cert);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    issued = true;
  }
  if (!existsSync(cert)) {
    console.log("Awaiting maintainer review:", id);
    continue;
  }
  certificate(cert, id, releaseKey);
  if (!revoked.includes(releaseKey))
    entries[id] = { package: record.package, releaseKey, repository: record.repository };
}
if (command === "issue" && !issued) throw Error("No matching developer request");
const expected = JSON.stringify(entries, null, 2);
if (command === "check") {
  if (read(registry).replaceAll("\r\n", "\n") !== expected)
    throw Error("Rebuild verified.json with bun scripts/developers.ts sync");
} else writeFileSync(registry, expected + "\n");
console.log(Object.keys(entries).length, "certified extensions,", revoked.length, "revoked keys");
