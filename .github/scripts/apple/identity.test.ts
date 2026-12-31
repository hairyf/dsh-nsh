import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import config from "../../../nsh.json" with { type: "json" };
import { buildEnvironment, selectIdentity } from "./identity.ts";
import {
  decodeBase64Strict,
  parseKeychainList,
  validateApiIds,
  validateApiKeyPem,
  validateCleanupRoot,
} from "./keychain.ts";
import { notaryCredentials } from "../package-macos/sign.ts";
import {
  activitiesId,
  distributionEntitlements,
  extensionInfoUpdates,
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
      APP_STORE_CONNECT_API_KEY: "pem",
      IOS_DISTRIBUTION_CERTIFICATE: "b64",
      IOS_DISTRIBUTION_CERTIFICATE_PASSWORD: "pwd",
      IOS_PROVISIONING_PROFILE: "profile",
      IOS_ACTIVITIES_PROVISIONING_PROFILE: "ext-profile",
      IOS_USES_NON_EXEMPT_ENCRYPTION: "false",
    }),
    build,
  );
});

test("CI keychain helpers validate inputs and restrict cleanup to RUNNER_TEMP", () => {
  assert.equal(
    decodeBase64Strict(Buffer.from("cert").toString("base64"), "CERT").toString(),
    "cert",
  );
  assert.throws(() => decodeBase64Strict("not-base64!", "CERT"));
  const pem = "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n";
  assert.equal(validateApiKeyPem(pem.replaceAll("\n", "\r\n")), pem);
  assert.throws(() => validateApiKeyPem(Buffer.from(pem).toString("base64")));
  assert.deepEqual(validateApiIds("266YT6T3Z3", "8fbd0529-23a5-4c18-bb13-a1db8403b7ca"), {
    keyId: "266YT6T3Z3",
    issuerId: "8fbd0529-23a5-4c18-bb13-a1db8403b7ca",
  });
  assert.throws(() => validateApiIds("bad", "8fbd0529-23a5-4c18-bb13-a1db8403b7ca"));
  assert.equal(
    validateCleanupRoot("/tmp/runner/apple-signing-1234", "/tmp/runner"),
    resolve("/tmp/runner/apple-signing-1234"),
  );
  assert.throws(() => validateCleanupRoot("/tmp/other/apple-signing-1234", "/tmp/runner"));
  assert.throws(() => validateCleanupRoot("/tmp/runner/wrong-prefix", "/tmp/runner"));
  assert.deepEqual(
    parseKeychainList('  "/Users/me/login.keychain-db"\n  "/Library/System.keychain"\n'),
    ["/Users/me/login.keychain-db", "/Library/System.keychain"],
  );
  assert.deepEqual(
    distributionEntitlements(
      {
        ...profile,
        entitlements: {
          ...entitlements,
          "application-identifier": team + "." + activitiesId,
        },
      },
      { team, hash },
      activitiesId,
    ),
    {
      ...entitlements,
      "application-identifier": team + "." + activitiesId,
    },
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

test("extensionInfoUpdates supplies required App Store extension Info.plist keys", () => {
  const parent = {
    DTPlatformName: "iphoneos",
    DTPlatformVersion: "26.5",
    DTSDKName: "iphoneos26.5",
    DTXcode: "2660",
    UIDeviceFamily: [1, 2],
    CFBundleIdentifier: "dev.dshnsh.app",
  };
  assert.deepEqual(
    extensionInfoUpdates(parent, { CFBundleIdentifier: "dev.dshnsh.app.activities" }),
    {
      DTPlatformName: "iphoneos",
      DTPlatformVersion: "26.5",
      DTSDKName: "iphoneos26.5",
      DTXcode: "2660",
      UIDeviceFamily: [1, 2],
      UIRequiredDeviceCapabilities: ["arm64"],
    },
  );
  assert.deepEqual(
    extensionInfoUpdates(parent, {
      DTPlatformName: "iphoneos",
      DTPlatformVersion: "26.5",
      DTSDKName: "iphoneos26.5",
      DTXcode: "2660",
      UIDeviceFamily: [1, 2],
      UIRequiredDeviceCapabilities: ["arm64"],
    }),
    {},
  );
  assert.deepEqual(extensionInfoUpdates({}, {}), {
    DTPlatformName: "iphoneos",
    UIRequiredDeviceCapabilities: ["arm64"],
  });
});
