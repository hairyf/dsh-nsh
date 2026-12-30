import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../../../nsh.json" with { type: "json" };
import { buildEnvironment, selectIdentity } from "./identity.ts";
import { notaryCredentials } from "../package-macos/sign.ts";
import {
  distributionEntitlements,
  iconDevices,
  opaqueIconIssue,
  parseExportCompliance,
} from "../package-ios/sign.ts";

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
      IOS_USES_NON_EXEMPT_ENCRYPTION: "false",
    }),
    build,
  );
});

test("parseExportCompliance accepts only explicit true, false, or unset", () => {
  assert.equal(parseExportCompliance(undefined), undefined);
  assert.equal(parseExportCompliance(""), undefined);
  assert.equal(parseExportCompliance("false"), false);
  assert.equal(parseExportCompliance("true"), true);
  for (const bad of ["NO", "YES", "0", "1", "FALSE", "true "]) {
    assert.throws(() => parseExportCompliance(bad));
  }
});

test("opaqueIconIssue requires opaque 1024x1024 AppIcon entries in Assets.car", () => {
  const header = { AssetStorageVersion: "Xcode 27.2" };
  const phone = {
    AssetType: "Icon Image",
    Name: "AppIcon",
    Idiom: "phone",
    PixelWidth: 1024,
    PixelHeight: 1024,
    Opaque: true,
  };
  const pad = { ...phone, Idiom: "pad" };
  assert.equal(opaqueIconIssue([header, phone, pad]), undefined);
  assert.match(opaqueIconIssue(null) ?? "", /JSON array/);
  assert.match(opaqueIconIssue([header]) ?? "", /Missing AppIcon/);
  assert.match(
    opaqueIconIssue([header, { ...phone, PixelWidth: 512, PixelHeight: 512 }]) ?? "",
    /1024x1024/,
  );
  assert.match(opaqueIconIssue([header, phone, { ...pad, Opaque: false }]) ?? "", /alpha channel/);
  assert.match(opaqueIconIssue([header, { ...phone, Opaque: undefined }]) ?? "", /alpha channel/);
});

test("iconDevices maps UIDeviceFamily to actool target devices", () => {
  assert.deepEqual(iconDevices({}), ["iphone", "ipad"]);
  assert.deepEqual(iconDevices({ UIDeviceFamily: [1, 2] }), ["iphone", "ipad"]);
  assert.deepEqual(iconDevices({ UIDeviceFamily: [1] }), ["iphone"]);
  assert.deepEqual(iconDevices({ UIDeviceFamily: [2, 2] }), ["ipad"]);
  assert.throws(() => iconDevices({ UIDeviceFamily: [] }));
  assert.throws(() => iconDevices({ UIDeviceFamily: [3] }));
});
