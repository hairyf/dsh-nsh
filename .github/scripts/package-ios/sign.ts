import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../../../nsh.json" with { type: "json" };
import {
  signingIdentity,
  verifySignature,
  writeEntitlements,
  type Identity,
} from "../apple/identity.ts";

type Profile = {
  team: string;
  expiration: string;
  certificate: string;
  devices: boolean;
  entitlements: Record<string, unknown>;
};

export function distributionEntitlements(profile: Profile, identity: Identity) {
  const id = identity.team + "." + config.id;
  assert.equal(profile.team, identity.team, "Wrong provisioning team");
  assert.equal(
    profile.certificate,
    identity.hash,
    "Profile does not contain the selected certificate",
  );
  assert(Date.parse(profile.expiration) > Date.now(), "Expired or invalid provisioning profile");
  assert(!profile.devices, "Expected App Store Connect distribution, not ad hoc or enterprise");
  const entitlements = profile.entitlements;
  assert.equal(entitlements["application-identifier"], id);
  assert.equal(entitlements["com.apple.developer.team-identifier"], identity.team);
  assert.equal(entitlements["get-task-allow"], false);
  assert.equal(entitlements["beta-reports-active"], true);
  // Never copy wildcard grants or unrelated capabilities from the profile.
  return {
    "application-identifier": id,
    "com.apple.developer.team-identifier": identity.team,
    "get-task-allow": false,
    "beta-reports-active": true,
  };
}

function loadProfile(path: string) {
  const input = execFileSync("security", ["cms", "-D", "-i", path]);
  const extract = (key: string, format = "raw") =>
    execFileSync("plutil", ["-extract", key, format, "-o", "-", "-"], {
      input,
      encoding: "utf8",
    }).trim();
  const has = (key: string) => spawnSync("plutil", ["-type", key, "-"], { input }).status === 0;
  // App Store Connect profiles have one distribution certificate.
  const cert = Buffer.from(extract("DeveloperCertificates.0"), "base64");
  return {
    team: extract("TeamIdentifier.0"),
    expiration: extract("ExpirationDate"),
    certificate: createHash("sha1").update(cert).digest("hex").toUpperCase(),
    devices: has("ProvisionedDevices") || has("ProvisionsAllDevices"),
    entitlements: JSON.parse(extract("Entitlements", "json")),
  };
}

export function iosSigning() {
  const profile = process.env.IOS_PROVISIONING_PROFILE;
  assert(profile, "Missing IOS_PROVISIONING_PROFILE path");
  const identity = signingIdentity("Apple Distribution");
  const entitlements = distributionEntitlements(loadProfile(profile), identity);
  return { profile, identity, entitlements };
}

export type Signing = ReturnType<typeof iosSigning>;

export function signApp(app: string, dir: string, signing: Signing) {
  const path = writeEntitlements(dir, signing.entitlements);
  copyFileSync(signing.profile, join(app, "embedded.mobileprovision"));
  execFileSync(
    "codesign",
    [
      "--force",
      "--sign",
      signing.identity.hash,
      "--entitlements",
      path,
      "--generate-entitlement-der",
      app,
    ],
    { stdio: "inherit" },
  );
}

export function verifySignedApp(app: string, signing: Signing) {
  verifySignature(app, signing.identity);
  assert(
    readFileSync(join(app, "embedded.mobileprovision")).equals(readFileSync(signing.profile)),
    "Embedded profile changed",
  );
  const input = execFileSync("codesign", ["--display", "--entitlements", "-", "--xml", app]);
  const entitlements = execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], {
    input,
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(entitlements), signing.entitlements);
}
