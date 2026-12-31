import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { selectIdentity, type Kind } from "./identity.ts";

export type Mode = "macos" | "ios";

const prefix = "apple-signing-";

export function decodeBase64Strict(value: string | undefined, label: string): Buffer {
  assert(value && value.trim().length > 0, `Missing ${label}`);
  const compact = value.replace(/\s+/g, "");
  assert(
    compact.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(compact),
    `Invalid Base64 in ${label}`,
  );
  const decoded = Buffer.from(compact, "base64");
  assert(decoded.length > 0, `Empty decoded payload for ${label}`);
  return decoded;
}

export function validateApiKeyPem(value: string | undefined): string {
  assert(value && value.trim().length > 0, "Missing APP_STORE_CONNECT_API_KEY");
  const normalized = value.replace(/\r\n/g, "\n").trim() + "\n";
  assert(
    normalized.startsWith("-----BEGIN PRIVATE KEY-----\n") &&
      normalized.includes("\n-----END PRIVATE KEY-----\n"),
    "APP_STORE_CONNECT_API_KEY must be raw .p8 PEM content, not Base64",
  );
  return normalized;
}

export function validateApiIds(keyId: string | undefined, issuerId: string | undefined) {
  assert(keyId && /^[A-Z0-9]{10}$/.test(keyId), "Invalid APP_STORE_CONNECT_KEY_ID");
  assert(
    issuerId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuerId),
    "Invalid APP_STORE_CONNECT_ISSUER_ID",
  );
  return { keyId, issuerId };
}

export function validateCleanupRoot(root: string | undefined, runnerTemp: string | undefined) {
  assert(runnerTemp && runnerTemp.trim().length > 0, "Missing RUNNER_TEMP");
  assert(root && root.trim().length > 0, "Missing APPLE_SIGNING_ROOT");
  const expectedParent = resolve(runnerTemp);
  const target = resolve(root);
  assert.equal(dirname(target), expectedParent, "Refusing unsafe signing cleanup path");
  assert(
    target.slice(expectedParent.length + 1).startsWith(prefix),
    "Refusing cleanup outside apple-signing-* directory",
  );
  return target;
}

export function parseKeychainList(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

function emitEnv(values: Record<string, string>) {
  const target = process.env.GITHUB_ENV;
  assert(target, "Missing GITHUB_ENV");
  for (const [key, value] of Object.entries(values)) {
    assert(!/[\r\n]/.test(value), `Unsafe newline in exported env ${key}`);
    appendFileSync(target, `${key}=${value}\n`);
  }
}

function install(mode: Mode) {
  assert.equal(process.platform, "darwin", "Apple CI keychain requires macOS");
  const runnerTemp = process.env.RUNNER_TEMP;
  assert(runnerTemp, "Missing RUNNER_TEMP");
  const team = process.env.APPLE_TEAM_ID ?? "";
  assert(/^[A-Z0-9]{10}$/.test(team), "Expected a ten-character APPLE_TEAM_ID");

  const kind: Kind = mode === "macos" ? "Developer ID Application" : "Apple Distribution";
  const certEnv = mode === "macos" ? "APPLE_CERTIFICATE" : "IOS_DISTRIBUTION_CERTIFICATE";
  const passEnv =
    mode === "macos" ? "APPLE_CERTIFICATE_PASSWORD" : "IOS_DISTRIBUTION_CERTIFICATE_PASSWORD";
  const certBytes = decodeBase64Strict(process.env[certEnv], certEnv);
  const certPassword = process.env[passEnv];
  assert(certPassword && certPassword.length > 0, `Missing ${passEnv}`);

  const apiPem = validateApiKeyPem(process.env.APP_STORE_CONNECT_API_KEY);
  const { keyId, issuerId } = validateApiIds(
    process.env.APP_STORE_CONNECT_KEY_ID,
    process.env.APP_STORE_CONNECT_ISSUER_ID,
  );

  const appProfile =
    mode === "ios"
      ? decodeBase64Strict(process.env.IOS_PROVISIONING_PROFILE, "IOS_PROVISIONING_PROFILE")
      : undefined;
  const activitiesProfile =
    mode === "ios" && process.env.IOS_ACTIVITIES_PROVISIONING_PROFILE
      ? decodeBase64Strict(
          process.env.IOS_ACTIVITIES_PROVISIONING_PROFILE,
          "IOS_ACTIVITIES_PROVISIONING_PROFILE",
        )
      : undefined;

  const root = mkdtempSync(join(resolve(runnerTemp), prefix));
  const keychain = join(root, "signing.keychain-db");
  const keychainPass = randomBytes(24).toString("hex");
  const p12Path = join(root, "certificate.p12");
  const keyDir = join(root, "private_keys");
  const keyPath = join(keyDir, `AuthKey_${keyId}.p8`);

  try {
    mkdirSync(keyDir, { mode: 0o700 });
    writeFileSync(p12Path, certBytes, { mode: 0o600, flag: "wx" });
    writeFileSync(keyPath, apiPem, { mode: 0o600, flag: "wx" });

    const existing = parseKeychainList(
      execFileSync("security", ["list-keychains", "-d", "user"], { encoding: "utf8" }),
    );
    writeFileSync(join(root, "keychains.json"), JSON.stringify(existing), { mode: 0o600 });

    execFileSync("security", ["create-keychain", "-p", keychainPass, keychain]);
    execFileSync("security", ["set-keychain-settings", keychain]);
    execFileSync("security", ["unlock-keychain", "-p", keychainPass, keychain]);
    execFileSync("security", [
      "import",
      p12Path,
      "-k",
      keychain,
      "-P",
      certPassword,
      "-f",
      "pkcs12",
      "-T",
      "/usr/bin/codesign",
      "-T",
      "/usr/bin/security",
    ]);
    rmSync(p12Path, { force: true });
    execFileSync("security", [
      "set-key-partition-list",
      "-S",
      "apple-tool:,apple:,codesign:",
      "-s",
      "-k",
      keychainPass,
      keychain,
    ]);
    execFileSync("security", [
      "list-keychains",
      "-d",
      "user",
      "-s",
      keychain,
      ...existing.filter((item) => item !== keychain),
    ]);

    const listing = execFileSync(
      "security",
      ["find-identity", "-v", "-p", "codesigning", keychain],
      {
        encoding: "utf8",
      },
    );
    const identity = selectIdentity(kind, team, listing);

    const exported: Record<string, string> = {
      APPLE_SIGNING_ROOT: root,
      APPLE_TEAM_ID: team,
      APPLE_SIGNING_SHA1: identity.hash,
      APPLE_API_KEY: keyPath,
      APPLE_API_KEY_ID: keyId,
      APPLE_API_ISSUER: issuerId,
    };

    if (appProfile) {
      const profilePath = join(root, "app.mobileprovision");
      writeFileSync(profilePath, appProfile, { mode: 0o600, flag: "wx" });
      exported.IOS_PROVISIONING_PROFILE = profilePath;
    }
    if (activitiesProfile) {
      const activitiesPath = join(root, "activities.mobileprovision");
      writeFileSync(activitiesPath, activitiesProfile, { mode: 0o600, flag: "wx" });
      exported.IOS_ACTIVITIES_PROVISIONING_PROFILE = activitiesPath;
    }

    emitEnv(exported);
    console.log(`Installed temporary ${mode} signing keychain for team ${team} (${identity.hash})`);
  } catch (error) {
    spawnSync("security", ["delete-keychain", keychain]);
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function cleanup() {
  if (!process.env.APPLE_SIGNING_ROOT) return;
  const root = validateCleanupRoot(process.env.APPLE_SIGNING_ROOT, process.env.RUNNER_TEMP);
  if (!existsSync(root)) return;
  assert(!lstatSync(root).isSymbolicLink(), "Refusing to clean up a symlink");

  const keychain = join(root, "signing.keychain-db");
  const saved = join(root, "keychains.json");
  if (existsSync(saved)) {
    const previous = JSON.parse(readFileSync(saved, "utf8"));
    if (Array.isArray(previous) && previous.length > 0) {
      spawnSync("security", ["list-keychains", "-d", "user", "-s", ...previous]);
    }
  }
  spawnSync("security", ["delete-keychain", keychain]);
  rmSync(root, { recursive: true, force: true });
  console.log("Removed temporary Apple signing keychain and credentials");
}

if (import.meta.main) {
  const command = process.argv[2];
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: { mode: { type: "string" } },
  });
  if (command === "install") {
    assert(values.mode === "macos" || values.mode === "ios", "Expected --mode macos or --mode ios");
    install(values.mode);
  } else if (command === "cleanup") {
    cleanup();
  } else {
    throw new Error("Expected subcommand: install | cleanup");
  }
}
