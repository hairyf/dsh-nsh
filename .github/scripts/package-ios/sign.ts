import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import config from "../../../nsh.json" with { type: "json" };
import { engineFrameworks, hasEngine } from "./engine.ts";
import {
  signingIdentity,
  verifySignature,
  writeEntitlements,
  type Identity,
} from "../apple/identity.ts";

export const extension = "DSHActivities.appex";
export const activitiesId = config.id + ".activities";

const extensionInheritedKeys = [
  "BuildMachineOSBuild",
  "DTCompiler",
  "DTPlatformBuild",
  "DTPlatformName",
  "DTPlatformVersion",
  "DTSDKBuild",
  "DTSDKName",
  "DTXcode",
  "DTXcodeBuild",
  "UIDeviceFamily",
] as const;

export function extensionInfoUpdates(
  appInfo: Record<string, unknown>,
  extInfo: Record<string, unknown>,
): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  for (const key of extensionInheritedKeys) {
    if (extInfo[key] === undefined && appInfo[key] !== undefined) {
      updates[key] = appInfo[key];
    }
  }
  if (updates.DTPlatformName === undefined && extInfo.DTPlatformName === undefined) {
    updates.DTPlatformName = "iphoneos";
  }
  const caps = extInfo.UIRequiredDeviceCapabilities;
  if (!Array.isArray(caps) || !caps.includes("arm64")) {
    updates.UIRequiredDeviceCapabilities = Array.isArray(caps) ? [...caps, "arm64"] : ["arm64"];
  }
  return updates;
}

type Profile = {
  team: string;
  expiration: string;
  certificate: string;
  devices: boolean;
  entitlements: Record<string, unknown>;
};

type AssetEntry = {
  AssetType?: unknown;
  Name?: unknown;
  Opaque?: unknown;
  PixelWidth?: unknown;
  PixelHeight?: unknown;
};

const flattenIconSwift = `
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let srcURL = URL(fileURLWithPath: CommandLine.arguments[1])
let dstURL = URL(fileURLWithPath: CommandLine.arguments[2])
guard let src = CGImageSourceCreateWithURL(srcURL as CFURL, nil),
      let cgImg = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
  fputs("Failed to read source icon: \\(srcURL.path)\\n", stderr)
  exit(1)
}
let w = cgImg.width
let h = cgImg.height
guard w == 1024 && h == 1024 else {
  fputs("Expected a 1024x1024 app icon, got \\(w)x\\(h)\\n", stderr)
  exit(1)
}
guard let ctx = CGContext(
  data: nil,
  width: w,
  height: h,
  bitsPerComponent: 8,
  bytesPerRow: w * 4,
  space: CGColorSpaceCreateDeviceRGB(),
  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
) else {
  fputs("Failed to create RGB graphics context\\n", stderr)
  exit(1)
}
ctx.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.draw(cgImg, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let outImg = ctx.makeImage(),
      let dest = CGImageDestinationCreateWithURL(dstURL as CFURL, UTType.png.identifier as CFString, 1, nil) else {
  fputs("Failed to create PNG destination: \\(dstURL.path)\\n", stderr)
  exit(1)
}
CGImageDestinationAddImage(dest, outImg, nil)
guard CGImageDestinationFinalize(dest) else {
  fputs("Failed to finalize opaque PNG: \\(dstURL.path)\\n", stderr)
  exit(1)
}
`;

export function parseExportCompliance(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === "false") return false;
  if (value === "true") return true;
  throw new Error('Expected IOS_USES_NON_EXEMPT_ENCRYPTION to be "true" or "false"');
}

export function opaqueIconIssue(entries: unknown): string | undefined {
  if (!Array.isArray(entries)) return "Expected assetutil JSON array";
  const icons = entries.filter(
    (entry): entry is AssetEntry =>
      typeof entry === "object" &&
      entry !== null &&
      (entry as AssetEntry).AssetType === "Icon Image" &&
      (entry as AssetEntry).Name === "AppIcon",
  );
  if (icons.length === 0) return "Missing AppIcon entries in Assets.car";
  if (!icons.some((icon) => icon.PixelWidth === 1024 && icon.PixelHeight === 1024))
    return "Missing 1024x1024 AppIcon in Assets.car";
  if (icons.some((icon) => icon.Opaque !== true))
    return "AppIcon in Assets.car contains an alpha channel";
  return undefined;
}

export function iconDevices(info: Record<string, unknown>): string[] {
  const family = info.UIDeviceFamily;
  if (family === undefined) return ["iphone", "ipad"];
  assert(Array.isArray(family) && family.length > 0, "Expected non-empty UIDeviceFamily");
  const devices: string[] = [];
  for (const item of family) {
    if (item === 1) devices.push("iphone");
    else if (item === 2) devices.push("ipad");
    else throw new Error("Unsupported UIDeviceFamily entry: " + String(item));
  }
  return [...new Set(devices)];
}

export function distributionEntitlements(
  profile: Profile,
  identity: Identity,
  bundleId = config.id,
) {
  const id = identity.team + "." + bundleId;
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

function readPlist(path: string): Record<string, unknown> {
  const json = execFileSync("plutil", ["-convert", "json", "-o", "-", path], {
    encoding: "utf8",
  });
  return JSON.parse(json);
}

function readAssetCatalog(app: string): unknown {
  const json = execFileSync("xcrun", ["assetutil", "--info", join(app, "Assets.car")], {
    encoding: "utf8",
  });
  return JSON.parse(json);
}

function flattenAppIcon(source: string, output: string) {
  execFileSync("swift", ["-", source, output], {
    input: flattenIconSwift,
    stdio: ["pipe", "inherit", "inherit"],
  });
}

// App Store Connect rejects iOS large app icons that contain an alpha channel (ITMS-90717).
function ensureOpaqueAppIcon(app: string, dir: string, iconSource = resolve("assets/icon.png")) {
  if (opaqueIconIssue(readAssetCatalog(app)) === undefined) return;
  const infoPath = join(app, "Info.plist");
  const info = readPlist(infoPath);
  const minOs = typeof info.MinimumOSVersion === "string" ? info.MinimumOSVersion : "15.0";
  const devices = iconDevices(info);

  const work = join(dir, "appicon");
  const catalog = join(work, "Assets.xcassets");
  const iconset = join(catalog, "AppIcon.appiconset");
  const compiled = join(work, "compiled");
  const partialPlist = join(work, "partial.plist");
  mkdirSync(iconset, { recursive: true });
  mkdirSync(compiled, { recursive: true });

  flattenAppIcon(iconSource, join(iconset, "icon.png"));
  writeFileSync(
    join(catalog, "Contents.json"),
    JSON.stringify({ info: { author: "xcode", version: 1 } }),
  );
  writeFileSync(
    join(iconset, "Contents.json"),
    JSON.stringify({
      images: [{ filename: "icon.png", idiom: "universal", platform: "ios", size: "1024x1024" }],
      info: { author: "xcode", version: 1 },
    }),
  );

  execFileSync(
    "xcrun",
    [
      "actool",
      catalog,
      "--compile",
      compiled,
      "--platform",
      "iphoneos",
      "--minimum-deployment-target",
      minOs,
      ...devices.flatMap((device) => ["--target-device", device]),
      "--app-icon",
      "AppIcon",
      "--output-partial-info-plist",
      partialPlist,
      "--output-format",
      "human-readable-text",
    ],
    { stdio: "inherit" },
  );

  const compiledCar = join(compiled, "Assets.car");
  const issue = opaqueIconIssue(
    JSON.parse(execFileSync("xcrun", ["assetutil", "--info", compiledCar], { encoding: "utf8" })),
  );
  assert.equal(issue, undefined, issue);

  rmSync(join(app, "Assets.car"), { force: true });
  for (const name of readdirSync(app)) {
    if (/^AppIcon.*\.png$/.test(name)) rmSync(join(app, name), { force: true });
  }
  copyFileSync(compiledCar, join(app, "Assets.car"));
  for (const name of readdirSync(compiled)) {
    if (/^AppIcon.*\.png$/.test(name)) copyFileSync(join(compiled, name), join(app, name));
  }

  const partial = readPlist(partialPlist);
  for (const key of ["CFBundleIcons", "CFBundleIcons~ipad"]) {
    if (partial[key] !== undefined) {
      execFileSync("plutil", ["-replace", key, "-json", JSON.stringify(partial[key]), infoPath]);
    }
  }
}

function applyExportCompliance(app: string, usesNonExemptEncryption: boolean) {
  execFileSync("plutil", [
    "-replace",
    "ITSAppUsesNonExemptEncryption",
    "-bool",
    usesNonExemptEncryption ? "YES" : "NO",
    join(app, "Info.plist"),
  ]);
}

// App Store Connect requires UIRequiredDeviceCapabilities (arm64) and DTPlatformName on .appex bundles (ITMS-90502 / 90507).
function ensureExtensionInfoPlist(app: string) {
  const extInfoPath = join(app, "PlugIns", extension, "Info.plist");
  if (!existsSync(extInfoPath)) return;
  const updates = extensionInfoUpdates(readPlist(join(app, "Info.plist")), readPlist(extInfoPath));
  for (const [key, value] of Object.entries(updates)) {
    execFileSync("plutil", ["-replace", key, "-json", JSON.stringify(value), extInfoPath]);
  }
}

function signBundle(
  bundle: string,
  dir: string,
  profile: string,
  entitlements: Record<string, unknown>,
  identity: Identity,
  entitlementsName: string,
) {
  const path = writeEntitlements(dir, entitlements, entitlementsName);
  copyFileSync(profile, join(bundle, "embedded.mobileprovision"));
  execFileSync(
    "codesign",
    [
      "--force",
      "--sign",
      identity.hash,
      "--entitlements",
      path,
      "--generate-entitlement-der",
      bundle,
    ],
    { stdio: "inherit" },
  );
}

function verifyBundle(
  bundle: string,
  profile: string,
  entitlements: Record<string, unknown>,
  identity: Identity,
) {
  verifySignature(bundle, identity);
  assert(
    readFileSync(join(bundle, "embedded.mobileprovision")).equals(readFileSync(profile)),
    "Embedded profile changed",
  );
  const input = execFileSync("codesign", ["--display", "--entitlements", "-", "--xml", bundle]);
  const actual = execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], {
    input,
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(actual), entitlements);
}

export function iosSigning() {
  const profile = process.env.IOS_PROVISIONING_PROFILE;
  assert(profile, "Missing IOS_PROVISIONING_PROFILE path");
  const identity = signingIdentity("Apple Distribution");
  const entitlements = distributionEntitlements(loadProfile(profile), identity, config.id);
  const activitiesProfile = process.env.IOS_ACTIVITIES_PROVISIONING_PROFILE;
  const activities = activitiesProfile
    ? {
        profile: activitiesProfile,
        entitlements: distributionEntitlements(
          loadProfile(activitiesProfile),
          identity,
          activitiesId,
        ),
      }
    : undefined;
  const usesNonExemptEncryption = parseExportCompliance(process.env.IOS_USES_NON_EXEMPT_ENCRYPTION);
  return { profile, identity, entitlements, activities, usesNonExemptEncryption };
}

export type Signing = ReturnType<typeof iosSigning>;

export function signApp(app: string, dir: string, signing: Signing) {
  if (hasEngine(app)) {
    for (const framework of engineFrameworks(app)) {
      execFileSync("codesign", ["--force", "--sign", signing.identity.hash, framework.dir], {
        stdio: "inherit",
      });
    }
  }
  const appex = join(app, "PlugIns", extension);
  if (existsSync(appex)) {
    assert(
      signing.activities,
      "Missing IOS_ACTIVITIES_PROVISIONING_PROFILE path for PlugIns/" + extension,
    );
    ensureExtensionInfoPlist(app);
    signBundle(
      appex,
      dir,
      signing.activities.profile,
      signing.activities.entitlements,
      signing.identity,
      "entitlements-activities.plist",
    );
  }
  ensureOpaqueAppIcon(app, dir);
  if (signing.usesNonExemptEncryption !== undefined) {
    applyExportCompliance(app, signing.usesNonExemptEncryption);
  }
  signBundle(
    app,
    dir,
    signing.profile,
    signing.entitlements,
    signing.identity,
    "entitlements.plist",
  );
}

export function verifySignedApp(app: string, signing: Signing) {
  if (hasEngine(app)) {
    for (const framework of engineFrameworks(app)) verifySignature(framework.dir, signing.identity);
  }
  const appex = join(app, "PlugIns", extension);
  if (existsSync(appex)) {
    assert(
      signing.activities,
      "Missing IOS_ACTIVITIES_PROVISIONING_PROFILE path for PlugIns/" + extension,
    );
    const extInfo = readPlist(join(appex, "Info.plist"));
    assert.equal(extInfo.DTPlatformName, "iphoneos", "Extension missing DTPlatformName");
    assert(
      Array.isArray(extInfo.UIRequiredDeviceCapabilities) &&
        extInfo.UIRequiredDeviceCapabilities.includes("arm64"),
      "Extension missing arm64 in UIRequiredDeviceCapabilities",
    );
    verifyBundle(
      appex,
      signing.activities.profile,
      signing.activities.entitlements,
      signing.identity,
    );
  }
  verifyBundle(app, signing.profile, signing.entitlements, signing.identity);
  const iconError = opaqueIconIssue(readAssetCatalog(app));
  assert.equal(iconError, undefined, iconError);
  if (signing.usesNonExemptEncryption !== undefined) {
    const info = readPlist(join(app, "Info.plist"));
    assert.equal(
      info.ITSAppUsesNonExemptEncryption,
      signing.usesNonExemptEncryption,
      "ITSAppUsesNonExemptEncryption does not match IOS_USES_NON_EXEMPT_ENCRYPTION",
    );
  }
}
