import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { buildEnvironment } from "../apple/identity.ts";
import { iosSigning, signApp, verifySignedApp, type Signing } from "./sign.ts";
import config from "../../../nsh.json" with { type: "json" };
import { mobileBuild, verifyMobileTag } from "../release/mobile.ts";
import { nativeVersion } from "../release/version.ts";

const appName = "DSH NSH.app";
const executable = "DSHNSH";

export function iosPlan(version: string) {
  const build = String(mobileBuild(version));
  // CFBundleShortVersionString is numeric even when the IPA filename carries an alpha.
  return { version: nativeVersion(version), build, file: `DSH.NSH_${version}.unsigned.ipa` };
}

type Plan = ReturnType<typeof iosPlan>;

export function checkInfo(info: Record<string, unknown>, plan: Plan) {
  assert.equal(info.CFBundlePackageType, "APPL");
  assert.equal(info.CFBundleExecutable, executable);
  assert.equal(info.CFBundleIdentifier, config.id);
  assert.equal(info.CFBundleShortVersionString, plan.version);
  assert.equal(info.CFBundleVersion, plan.build);
  assert.equal(info.DTPlatformName, "iphoneos");
  assert.deepEqual(info.CFBundleSupportedPlatforms, ["iPhoneOS"]);
}

// Apple silicon simulators are arm64 too. Check LC_BUILD_VERSION independently
// of Info.plist. Apple's platform number 2 is iOS (7 is the iOS simulator).
export function checkDevice(archs: string, commands: string) {
  assert.equal(archs.trim(), "arm64", "Expected only arm64");
  const platforms = Array.from(commands.matchAll(/^\s*platform\s+(\S+)/gm), (match) => match[1]);
  assert.equal(platforms.length, 1, "Expected one Mach-O platform");
  assert.match(platforms[0], /^(IOS|2)$/i, "Expected a physical iOS device binary");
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
  for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), `Unexpected symlink: ${entry.name}`);
    if (
      signed &&
      entry.parentPath === join(app, "_CodeSignature") &&
      entry.name === "CodeResources" &&
      entry.isFile()
    )
      continue;
    if (
      signed &&
      entry.parentPath === app &&
      ((entry.name === "embedded.mobileprovision" && entry.isFile()) ||
        (entry.name === "_CodeSignature" && entry.isDirectory()))
    )
      continue;
    assert.doesNotMatch(
      entry.name,
      /^(?:_CodeSignature|CodeResources)$|\.(?:mobileprovision|provisionprofile|appex|app|framework|dylib)$/i,
    );
  }
  return app;
}

function verify(root: string, plan: Plan, staging: boolean, signing?: Signing) {
  const app = payloadApp(root, !!signing);
  const binary = join(app, executable);
  accessSync(binary, constants.X_OK);
  for (const file of [executable, "Assets.car", "nsh/bundle.nshc"]) {
    const stat = lstatSync(join(app, file));
    assert(stat.isFile() && stat.size > 0, `Invalid app file: ${file}`);
  }
  const metadata: { id: string } = JSON.parse(readFileSync(join(app, "nsh/app.json"), "utf8"));
  assert.equal(metadata.id, config.id);
  const plist = execFileSync("plutil", ["-convert", "json", "-o", "-", join(app, "Info.plist")], {
    encoding: "utf8",
  });
  checkInfo(JSON.parse(plist), plan);
  checkDevice(
    execFileSync("lipo", ["-archs", binary], { encoding: "utf8" }),
    execFileSync("xcrun", ["vtool", "-show-build", binary], { encoding: "utf8" }),
  );
  if (signing) return verifySignedApp(app, signing);
  if (staging && inspectSignature(binary) === "adhoc") {
    execFileSync("codesign", ["--remove-signature", binary], { stdio: "inherit" });
  }
  assert.equal(inspectSignature(binary), "unsigned");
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
  verify(stage, plan, true);
  const ipa = join(out, plan.file);
  const check = join(out, "check");
  execFileSync("ditto", ["-c", "-k", "--norsrc", "--keepParent", payload, ipa]);
  execFileSync("ditto", ["-x", "-k", ipa, check]);
  verify(check, plan, false);
  mkdirSync("dist/release", { recursive: true });
  copyFileSync(ipa, join("dist/release", plan.file));
}

// Signing can run separately. Never place a store IPA among the public sideloading assets.
export function signIpa(out: string, plan: Plan, signing: Signing) {
  const stage = join(out, "store");
  const check = join(out, "verify-store");
  const file = plan.file.replace(".unsigned.ipa", ".appstore.ipa");
  const ipa = join(out, file);
  execFileSync("ditto", ["-x", "-k", join("dist/release", plan.file), stage]);
  verify(stage, plan, false);
  const payload = join(stage, "Payload");
  signApp(join(payload, appName), out, signing);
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
  if (process.env.RELEASE === "true") verifyMobileTag(process.env, version);
  const plan = iosPlan(version);
  const signing = flags.sign ? iosSigning() : undefined;
  const out = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "dsh-ios-"));
  try {
    if (!flags["skip-build"]) build(out, plan, version);
    if (signing) signIpa(out, plan, signing);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
