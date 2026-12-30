import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../../../nsh.json" with { type: "json" };
import { buildEnvironment, selectIdentity } from "./identity.ts";
import { notaryCredentials } from "../package-macos/sign.ts";
import { distributionEntitlements } from "../package-ios/sign.ts";

const team = "ABCDE12345";
const hash = "A".repeat(40);
const other = "B".repeat(40);
const kind = "Apple Distribution";
const listing = [
  "  1) " + hash + ' "Apple Distribution: Name (' + team + ')"',
  "  2) " + other + ' "Developer ID Application: Name (' + team + ')"',
  "  3) " + other + ' "Apple Distribution: Name (ZZZZZ12345)"',
].join("\n");

test("only sign with a unique valid identity of the correct class and team", () => {
  assert.deepEqual(selectIdentity(kind, team, listing), { team, hash });
  assert.equal(selectIdentity("Developer ID Application", team, listing).hash, other);
  const ambiguous = listing + "\n" + listing.replace(hash, other);
  assert.throws(() => selectIdentity(kind, team, ambiguous));
  assert.equal(selectIdentity(kind, team, ambiguous, hash.toLowerCase()).hash, hash);
  assert.throws(() => selectIdentity(kind, team, listing, other));
  assert.throws(() => selectIdentity(kind, "", listing));
  assert.throws(() => selectIdentity(kind, team, "0 valid identities found"));
});

test("macOS notarization requires a profile or complete team credentials", () => {
  assert.throws(() => notaryCredentials({}));
  assert.throws(() => notaryCredentials({ APPLE_API_KEY: "file" }));
  assert.deepEqual(notaryCredentials({ APPLE_NOTARY_PROFILE: "name" }), [
    "--keychain-profile",
    "name",
  ]);
  assert.deepEqual(
    notaryCredentials({
      APPLE_API_KEY: "file",
      APPLE_API_KEY_ID: "id",
      APPLE_API_ISSUER: "issuer",
    }),
    ["--key", "file", "--key-id", "id", "--issuer", "issuer"],
  );
});

const entitlements = {
  "application-identifier": team + "." + config.id,
  "com.apple.developer.team-identifier": team,
  "get-task-allow": false,
  "beta-reports-active": true,
};
const profile = {
  team,
  expiration: "2099-01-01T00:00:00Z",
  certificate: hash,
  devices: false,
  entitlements,
};
test("App Store profiles must match the exact bundle, team and certificate", () => {
  assert.deepEqual(
    distributionEntitlements(
      { ...profile, entitlements: { ...entitlements, "keychain-access-groups": ["*"] } },
      { team, hash },
    ),
    entitlements,
  );
  for (const mismatch of [
    { team: "ZZZZZ12345" },
    { certificate: other },
    { devices: true },
    { expiration: "2001-01-01" },
    { expiration: "invalid" },
    ...[
      { "application-identifier": team + ".*" },
      { "application-identifier": team + ".wrong.app" },
      { "com.apple.developer.team-identifier": "ZZZZZ12345" },
      { "get-task-allow": true },
      { "beta-reports-active": false },
    ].map((values) => ({ entitlements: { ...entitlements, ...values } })),
  ])
    assert.throws(() => distributionEntitlements({ ...profile, ...mismatch }, { team, hash }));
});

test("native build subprocesses do not inherit Apple signing settings", () => {
  const build = { PATH: "bin", DSH_NSH_OFFLINE_DIR: "resources" };
  assert.deepEqual(
    buildEnvironment({
      ...build,
      APPLE_TEAM_ID: team,
      APPLE_API_KEY: "key",
      APPLE_NOTARY_PROFILE: "profile",
      IOS_PROVISIONING_PROFILE: "profile",
    }),
    build,
  );
});
