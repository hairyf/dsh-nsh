import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { buildEnvironment } from "../apple/identity.ts";
import {
  buildEngine,
  checkEngineLayout,
  engineFrameworks,
  hasEngine,
  verifyRuntime,
} from "./engine.ts";
import {
  activitiesId,
  extension,
  extensionInfoUpdates,
  iosSigning,
  signApp,
  verifySignedApp,
  type Signing,
} from "./sign.ts";
import config from "../../../nsh.json" with { type: "json" };
import { mobileBuild, verifyMobileTag } from "../release/mobile.ts";
import { nativeVersion } from "../release/version.ts";

const appName = "DSH NSH.app";
const executable = "DSHNSH";
const widget = "DSHActivities";

export function iosPlan(version: string, buildOverride?: string) {
  let build = String(mobileBuild(version));
  if (buildOverride !== undefined && buildOverride !== "") {
    assert(/^[1-9]\d{0,8}$/.test(buildOverride), "Expected a positive integer IOS_BUILD_OVERRIDE");
    build = buildOverride;
  }
  // CFBundleShortVersionString is numeric even when the IPA filename carries an alpha.
  return { version: nativeVersion(version), build, file: `DSH.NSH_${version}.unsigned.ipa` };
}

type Plan = ReturnType<typeof iosPlan>;

export function checkInfo(info: Record<string, unknown>, plan: Plan, recovering = false) {
  assert.equal(info.CFBundlePackageType, "APPL");
  assert.equal(info.CFBundleExecutable, executable);
  assert.equal(info.CFBundleIdentifier, config.id);
  assert.equal(info.CFBundleShortVersionString, plan.version);
  assert.equal(info.CFBundleVersion, plan.build);
  assert.equal(info.DTPlatformName, "iphoneos");
  assert.deepEqual(info.CFBundleSupportedPlatforms, ["iPhoneOS"]);
  // Recovery can reuse a verified unsigned IPA built before LAN privacy copy was added.
  if (recovering && info.NSLocalNetworkUsageDescription === undefined) return;
  assert(
    typeof info.NSLocalNetworkUsageDescription === "string" &&
      info.NSLocalNetworkUsageDescription.trim(),
    "Missing NSLocalNetworkUsageDescription for LAN and iroh pairing",
  );
}

// Apple silicon simulators are arm64 too. Check LC_BUILD_VERSION independently
// of Info.plist. Apple's platform number 2 is iOS (7 is the iOS simulator).
export function checkDevice(archs: string, commands: string) {
  assert.equal(archs.trim(), "arm64", "Expected only arm64");
  const platforms = Array.from(commands.matchAll(/^\s*platform\s+(\S+)/gm), (match) => match[1]);
  assert.equal(platforms.length, 1, "Expected one Mach-O platform");
  assert.match(platforms[0], /^(IOS|2)$/i, "Expected a physical iOS device binary");
}

// App Store Connect rejects app extensions (ITMS-90898) unless LC_MAIN enters
// Foundation's _NSExtensionMain stub instead of Swift's synthesized _main.
export function checkExtensionEntry(loadCommands: string, indirectSymbols: string) {
  const textSeg = loadCommands.match(/segname __TEXT\b[\s\S]*?\bvmaddr\s+(0x[0-9a-f]+)/i);
  assert(textSeg, "Missing __TEXT segment vmaddr in extension Mach-O");
  const mainCmd = loadCommands.match(/cmd LC_MAIN\b[\s\S]*?\bentryoff\s+(\d+)/);
  assert(mainCmd, "Missing LC_MAIN entryoff in extension Mach-O");
  const entryAddr = BigInt(textSeg[1]) + BigInt(mainCmd[1]);
  const stubs = indirectSymbols.match(
    /Indirect symbols for \(__TEXT,__stubs\)[^\n]*\n([\s\S]*?)(?:\nIndirect symbols for |\n*$)/,
  );
  assert(stubs, "Missing (__TEXT,__stubs) indirect symbols in extension Mach-O");
  const entryLine = stubs[1]
    .split("\n")
    .map((line) => line.trim())
    .find((line) => {
      const match = line.match(/^(0x[0-9a-f]+)\s+\S+\s+(\S+)$/i);
      return match !== null && BigInt(match[1]) === entryAddr;
    });
  assert(
    entryLine && /\s_NSExtensionMain$/.test(entryLine),
    "Expected DSHActivities LC_MAIN entry point to target _NSExtensionMain (ITMS-90898)",
  );
}

// Only a linker-generated ad hoc signature may be removed. An arbitrary
// codesign failure is not evidence that the binary is unsigned.
export function signature(status: number | null, diagnostic: string): "unsigned" | "adhoc" {
  if (status === 1 && /code object is not signed at all/.test(diagnostic)) return "unsigned";
  if (status === 0 && /^Signature=adhoc$/m.test(diagnostic)) return "adhoc";
  throw new Error(`Unexpected iOS code signature or codesign error: ${diagnostic}`);
}

function inspectSignature(binary: string) {
  const result = spawnSync("codesign", ["--display", "--verbose=4", binary], { encoding: "utf8" });
  if (result.error) throw result.error;
  return signature(result.status, result.stderr);
}

export function payloadApp(root: string, signed = false) {
  assert.deepEqual(readdirSync(root), ["Payload"]);
  const payload = join(root, "Payload");
  assert(lstatSync(payload).isDirectory());
  assert.deepEqual(readdirSync(payload), [appName]);
  const app = join(payload, appName);
  assert(lstatSync(app).isDirectory());
  const appex = join(app, "PlugIns", extension);
  const frameworks = engineFrameworks(app).map(({ dir }) => dir);
  const signedRoots = new Set([app, appex, ...frameworks]);
  const signatureDirs = new Set([...signedRoots].map((dir) => join(dir, "_CodeSignature")));
  for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), `Unexpected symlink: ${entry.name}`);
    if (entry.isDirectory() && signedRoots.has(join(entry.parentPath, entry.name))) continue;
    if (
      signed &&
      signatureDirs.has(entry.parentPath) &&
      entry.name === "CodeResources" &&
      entry.isFile()
    )
      continue;
    if (
      signed &&
      signedRoots.has(entry.parentPath) &&
      ((entry.name === "embedded.mobileprovision" &&
        entry.isFile() &&
        (entry.parentPath === app || entry.parentPath === appex)) ||
        (entry.name === "_CodeSignature" && entry.isDirectory()))
    )
      continue;
    assert.doesNotMatch(
      entry.name,
      /^(?:_CodeSignature|CodeResources)$|\.(?:mobileprovision|provisionprofile|appex|app|framework|dylib|so|node)$/i,
    );
  }
  if (hasEngine(app)) checkEngineLayout(app, signed);
  return app;
}

function verifyBinary(binary: string, staging: boolean, signed: boolean) {
  accessSync(binary, constants.X_OK);
  checkDevice(
    execFileSync("lipo", ["-archs", binary], { encoding: "utf8" }),
    execFileSync("xcrun", ["vtool", "-show-build", binary], { encoding: "utf8" }),
  );
  if (signed) return;
  if (staging && inspectSignature(binary) === "adhoc") {
    execFileSync("codesign", ["--remove-signature", binary], { stdio: "inherit" });
  }
  assert.equal(inspectSignature(binary), "unsigned");
}

function verify(
  root: string,
  plan: Plan,
  staging: boolean,
  signing?: Signing,
  requireExtPlatform = true,
) {
  const app = payloadApp(root, !!signing);
  const binary = join(app, executable);
  for (const file of [executable, "Assets.car", "nsh/bundle.nshc"]) {
    const stat = lstatSync(join(app, file));
    assert(stat.isFile() && stat.size > 0, `Invalid app file: ${file}`);
  }
  const metadata: { id: string } = JSON.parse(readFileSync(join(app, "nsh/app.json"), "utf8"));
  assert.equal(metadata.id, config.id);
  const plist = execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Info.plist")], {
    encoding: "utf8",
  });
  const info = JSON.parse(plist);
  checkInfo(info, plan, !staging && !signing && !!process.env.IOS_RECOVER_RUN);
  assert.equal(info.NSSupportsLiveActivities, true);
  const dir = join(app, "PlugIns", extension);
  const activity = JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", join(dir, "Info.plist")], {
      encoding: "utf8",
    }),
  );
  assert.equal(activity.CFBundleIdentifier, activitiesId);
  assert.equal(activity.CFBundleShortVersionString, plan.version);
  assert.equal(activity.CFBundleVersion, plan.build);
  assert.equal(activity.CFBundleExecutable, widget);
  assert.equal(activity.NSExtension.NSExtensionPointIdentifier, "com.apple.widgetkit-extension");
  if (requireExtPlatform) {
    assert.equal(activity.DTPlatformName, "iphoneos");
    assert(
      Array.isArray(activity.UIRequiredDeviceCapabilities) &&
        activity.UIRequiredDeviceCapabilities.includes("arm64"),
    );
  }
  const widgetBin = join(dir, widget);
  verifyBinary(widgetBin, staging, !!signing);
  checkExtensionEntry(
    execFileSync("otool", ["-l", widgetBin], { encoding: "utf8" }),
    execFileSync("otool", ["-Iv", widgetBin], { encoding: "utf8" }),
  );
  verifyBinary(binary, staging, !!signing);
  if (hasEngine(app)) {
    verifyRuntime(app);
    for (const { name, dir } of engineFrameworks(app)) {
      const frameworkInfo = JSON.parse(
        execFileSync("plutil", ["-convert", "json", "-o", "-", join(dir, "Info.plist")], {
          encoding: "utf8",
        }),
      );
      assert.equal(frameworkInfo.CFBundleExecutable, name);
      assert.equal(frameworkInfo.CFBundlePackageType, "FMWK");
      assert.equal(frameworkInfo.DTPlatformName, "iphoneos");
      assert.deepEqual(frameworkInfo.CFBundleSupportedPlatforms, ["iPhoneOS"]);
      const library = join(dir, name);
      verifyBinary(library, staging, !!signing);
      const id = execFileSync("otool", ["-D", library], { encoding: "utf8" })
        .trim()
        .split("\n")
        .at(-1);
      assert.equal(id, "@rpath/" + name + ".framework/" + name);
    }
  } else {
    // TestFlight recovery may be signing a verified release from before local iOS support.
    assert(!staging && process.env.IOS_RECOVER_RUN, "Missing iOS engine");
  }
  if (signing) verifySignedApp(app, signing);
}

function buildWidget(app: string, plan: Plan) {
  const dir = join(app, "PlugIns", extension);
  mkdirSync(dir, { recursive: true });
  const source = resolve("crates/notifications/apple");
  const sources = [
    "ClassicShared",
    "ClassicWidget",
    "BotShared",
    "BotWidget",
    "BotAvatar",
    "Widget",
  ];
  execFileSync(
    "xcrun",
    [
      "--sdk",
      "iphoneos",
      "swiftc",
      "-O",
      "-parse-as-library",
      "-application-extension",
      "-target",
      "arm64-apple-ios16.2",
      "-module-name",
      widget,
      "-Xlinker",
      "-e",
      "-Xlinker",
      "_NSExtensionMain",
      ...sources.map((name) => join(source, name + ".swift")),
      "-o",
      join(dir, widget),
    ],
    { stdio: "inherit" },
  );
  const appInfo = JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Info.plist")], {
      encoding: "utf8",
    }),
  );
  const basePlist: Record<string, unknown> = {
    CFBundleIdentifier: activitiesId,
    CFBundleVersion: plan.build,
    CFBundleShortVersionString: plan.version,
    CFBundleExecutable: widget,
    CFBundleName: widget,
    CFBundleDisplayName: "DSH NSH",
    CFBundlePackageType: "XPC!",
    MinimumOSVersion: "16.2",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleSupportedPlatforms: ["iPhoneOS"],
    NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
  };
  const plist = join(dir, "Info.plist");
  writeFileSync(
    plist,
    JSON.stringify({ ...basePlist, ...extensionInfoUpdates(appInfo, basePlist) }),
  );
  execFileSync("plutil", ["-convert", "binary1", plist]);
}

function build(out: string, plan: Plan, version: string) {
  // NSH 0.11 produces a device .app without --sign and --profile. Reuse its
  // make_ipa layout and ditto flags without invoking the signed IPA path.
  execFileSync(
    "nsh",
    [
      "package",
      ".",
      "--target",
      "ios",
      "--name",
      "DSH NSH",
      "--app-version",
      version,
      "--build",
      plan.build,
      "--icon",
      resolve("assets/icon.png"),
      "--out",
      out,
    ],
    { stdio: "inherit", env: buildEnvironment(process.env) },
  );
  const stage = join(out, "stage");
  const payload = join(stage, "Payload");
  mkdirSync(payload, { recursive: true });
  renameSync(join(out, appName), join(payload, appName));
  if (version !== plan.version)
    execFileSync("plutil", [
      "-replace",
      "CFBundleShortVersionString",
      "-string",
      plan.version,
      join(payload, appName, "Info.plist"),
    ]);
  buildWidget(join(payload, appName), plan);
  buildEngine(join(payload, appName), out);
  verify(stage, plan, true);
  const ipa = join(out, plan.file);
  const check = join(out, "check");
  execFileSync("ditto", ["-c", "-k", "--norsrc", "--keepParent", payload, ipa]);
  execFileSync("ditto", ["-x", "-k", ipa, check]);
  verify(check, plan, false);
  mkdirSync("dist/release", { recursive: true });
  copyFileSync(ipa, join("dist/release", plan.file));
}

function stampBuildNumber(app: string, build: string) {
  for (const plistPath of [
    join(app, "Info.plist"),
    join(app, "PlugIns", extension, "Info.plist"),
  ]) {
    if (existsSync(plistPath)) {
      execFileSync("plutil", ["-replace", "CFBundleVersion", "-string", build, plistPath]);
    }
  }
}

// Signing can run separately. Never place a store IPA among the public sideloading assets.
export function signIpa(out: string, plan: Plan, signing: Signing, buildOverride?: string) {
  const stage = join(out, "store");
  const check = join(out, "verify-store");
  const file = plan.file.replace(".unsigned.ipa", ".appstore.ipa");
  const ipa = join(out, file);
  execFileSync("ditto", ["-x", "-k", join("dist/release", plan.file), stage]);
  const verifyPlan = buildOverride
    ? { ...plan, build: String(mobileBuild(process.env.VERSION || config.version)) }
    : plan;
  const payload = join(stage, "Payload");
  const app = join(payload, appName);
  if (buildOverride) {
    // Allow manual dispatch to bump CFBundleVersion after verifying the canonical unsigned IPA.
    verify(stage, verifyPlan, false, undefined, false);
    stampBuildNumber(app, plan.build);
  } else {
    verify(stage, plan, false, undefined, false);
  }
  if (process.env.IOS_RECOVER_RUN) {
    execFileSync("plutil", [
      "-replace",
      "NSLocalNetworkUsageDescription",
      "-string",
      config.ios.infoPlist.NSLocalNetworkUsageDescription,
      join(app, "Info.plist"),
    ]);
  }
  signApp(app, out, signing);
  execFileSync("ditto", ["-c", "-k", "--norsrc", "--keepParent", payload, ipa]);
  execFileSync("ditto", ["-x", "-k", ipa, check]);
  verify(check, plan, false, signing);
  mkdirSync("dist/signed", { recursive: true });
  copyFileSync(ipa, join("dist/signed", file));
}

if (import.meta.main) {
  assert.equal(process.platform, "darwin");
  assert.equal(process.arch, "arm64");
  const { values: flags } = parseArgs({
    options: { sign: { type: "boolean" }, "skip-build": { type: "boolean" } },
  });
  assert(!flags["skip-build"] || flags.sign, "--skip-build requires --sign");
  const version = process.env.VERSION ?? (flags.sign ? config.version : "");
  const buildOverride = flags.sign ? process.env.IOS_BUILD_OVERRIDE : undefined;
  if (process.env.RELEASE === "true") {
    assert(!buildOverride, "IOS_BUILD_OVERRIDE is not permitted for release tags");
    verifyMobileTag(process.env, version);
  }
  const plan = iosPlan(version, buildOverride);
  const signing = flags.sign ? iosSigning() : undefined;
  const out = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "dsh-ios-"));
  try {
    if (!flags["skip-build"]) build(out, plan, version);
    if (signing) signIpa(out, plan, signing, flags["skip-build"] ? buildOverride : undefined);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
