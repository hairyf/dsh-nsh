import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkVersion } from "../tui/packages.ts";

export const linkDir = "packages/dsh-nsh-link";

export function linkManifest(version: string) {
  const checked = checkVersion(version);
  const raw = JSON.parse(readFileSync(join(linkDir, "package.json"), "utf8"));
  assert.equal(raw.name, "dsh-nsh-link");
  assert.equal(raw.icon, "./icon.svg");
  assert.equal(raw.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.ok(raw.dependencies?.["@number0/iroh"], "@number0/iroh must be in dependencies");
  const { scripts: _scripts, private: _private, ...rest } = raw;
  return { ...rest, version: checked };
}

export function tarballName(pkg: { name: string; version: string }) {
  return `${pkg.name.replace(/^@/, "").replace("/", "-")}-${pkg.version}.tgz`;
}

export function packLink(outDir: string, version: string) {
  const manifest = linkManifest(version);
  const dest = resolve(outDir);
  mkdirSync(dest, { recursive: true });
  const stage = mkdtempSync(join(tmpdir(), "dsh-nsh-link-pack-"));
  try {
    for (const entry of manifest.files as string[]) {
      cpSync(join(linkDir, entry), join(stage, entry), { recursive: true });
    }
    writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    execFileSync("npm", ["pack", "--pack-destination", dest, "--silent"], {
      cwd: stage,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    const file = join(dest, tarballName(manifest));
    const listing = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).trim().split(/\r?\n/);
    for (const required of [
      "package/package.json",
      "package/index.js",
      "package/client.js",
      "package/cordis.patch.yml",
      "package/icon.svg",
    ]) {
      assert(listing.includes(required), `Missing ${required} in ${file}`);
    }
    return { manifest, file };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
