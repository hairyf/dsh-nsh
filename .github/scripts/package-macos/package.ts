import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { machine, tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import appConfig from "../../../nsh.json" with { type: "json" };
import { buildEnvironment, verifySignature, type Identity } from "../apple/identity.ts";
import { macSigning, notarize, signMac } from "./sign.ts";
import { appVersion, nativeVersion } from "../release/version.ts";

export function macPlan(env: NodeJS.ProcessEnv, native: string, crossSign = false) {
  const { ARCH: arch, FLAVOR: flavor } = env;
  const version = appVersion(env.VERSION);
  assert(arch === "x64" || arch === "arm64", "Unsupported macOS architecture");
  const machine = arch === "x64" ? "x86_64" : "arm64";
  if (!crossSign) assert.equal(native, machine, "Expected a native Mac");
  assert(flavor === "standard" || flavor === "offline", "Unsupported macOS flavor");
  const suffix = arch === "arm64" ? "aarch64" : "x64";
  return {
    machine,
    flavor,
    version,
    bundleVersion: nativeVersion(version),
    dmg: `DSH.NSH_${version}.${flavor === "offline" ? "Offline." : ""}${suffix}.dmg`,
  };
}

type Plan = ReturnType<typeof macPlan>;

export function verifyApp(app: string, plan: Plan, identity?: Identity) {
  const contents = join(app, "Contents");
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], {
    stdio: "inherit",
  });
  // codesign writes signature details to stderr even on success.
  const signature = spawnSync("codesign", ["--display", "--verbose=4", app], { encoding: "utf8" });
  if (signature.error) throw signature.error;
  assert.equal(signature.status, 0, signature.stderr);
  if (identity) {
    verifySignature(app, identity);
    assert.match(signature.stderr, /^CodeDirectory .*flags=.*\bruntime\b/m);
    assert.match(signature.stderr, /^Timestamp=.+/m);
    execFileSync("xcrun", ["stapler", "validate", app], { stdio: "inherit" });
  } else assert.match(signature.stderr, /^Signature=adhoc$/m);
  const plist = (key: string) =>
    execFileSync("plutil", ["-extract", key, "raw", join(contents, "Info.plist")], {
      encoding: "utf8",
    }).trim();
  assert.equal(plist("CFBundleIdentifier"), appConfig.id);
  assert.equal(plist("CFBundleShortVersionString"), plan.bundleVersion);
  const executable = join(contents, "MacOS", plist("CFBundleExecutable"));
  assert.equal(
    execFileSync("lipo", ["-archs", executable], { encoding: "utf8" }).trim(),
    plan.machine,
  );
  for (const file of ["AppIcon.icns", "nsh/bundle.nshc"]) {
    const resource = statSync(join(contents, "Resources", file));
    assert(resource.isFile() && resource.size > 0, `Missing or empty resource: ${file}`);
  }
}

// Spotlight sometimes holds a new volume open. Retry only transient disk
// errors, never a signing or verification failure.
export async function diskImage(command: "create" | "attach" | "detach", ...args: string[]) {
  for (let attempt = 1; ; attempt++) {
    const result = spawnSync("hdiutil", [command, ...args], { encoding: "utf8" });
    if (result.error) throw result.error;
    const log = result.stdout + result.stderr;
    console.log(log.trim());
    if (result.status === 0) return;
    if (attempt === 3 || !/Resource busy|DiskArbitration|drive not detached/.test(log)) {
      throw new Error(`hdiutil ${command} failed: ${result.signal ?? result.status}`);
    }
    await delay(attempt * 2000);
  }
}

function buildApp(out: string, plan: Plan) {
  const app = "DSH NSH.app";
  execFileSync(
    "nsh",
    [
      "package",
      ".",
      "--target",
      "macos",
      "--name",
      "DSH NSH",
      "--app-version",
      plan.version,
      "--icon",
      resolve("assets/icon.png"),
      "--arch",
      plan.machine,
      "--sign",
      "-",
      "--out",
      out,
    ],
    { stdio: "inherit", env: buildEnvironment(process.env) },
  );
  if (plan.bundleVersion !== plan.version) {
    // Keep SemVer in NSH's updater, and Apple's numeric version in Info.plist.
    execFileSync("plutil", [
      "-replace",
      "CFBundleShortVersionString",
      "-string",
      plan.bundleVersion,
      join(out, app, "Contents/Info.plist"),
    ]);
    execFileSync("codesign", ["--force", "--sign", "-", join(out, app)]);
  }
}

export async function buildDmg(out: string, plan: Plan, signing?: ReturnType<typeof macSigning>) {
  const app = "DSH NSH.app";
  const path = join(out, app);
  verifyApp(path, plan);
  if (signing) {
    // Notarize the app first so the updater and the DMG carry the same stapled app.
    signMac(path, signing.identity, true);
    const zip = join(out, "notarize.zip");
    execFileSync("ditto", ["-c", "-k", "--keepParent", path, zip]);
    notarize(path, zip, signing.credentials);
    verifyApp(path, plan, signing.identity);
  }
  if (plan.flavor === "standard") {
    mkdirSync("dist/updates", { recursive: true });
    const arch = plan.machine === "arm64" ? "aarch64" : "x86_64";
    const archive = "DSH-NSH-" + plan.version + "-macos-" + arch + ".tar.gz";
    execFileSync("tar", ["-czf", join("dist/updates", archive), "-C", out, app], {
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
  }
  const volume = join(out, "volume");
  const mount = join(out, "mount");
  const dmg = join(out, plan.dmg);
  mkdirSync(volume);
  mkdirSync(mount);
  renameSync(join(out, app), join(volume, app));
  symlinkSync("/Applications", join(volume, "Applications"));
  await diskImage(
    "create",
    "-ov",
    "-volname",
    "DSH NSH",
    "-fs",
    "HFS+",
    "-format",
    "UDZO",
    "-srcfolder",
    volume,
    dmg,
  );
  if (signing) {
    signMac(dmg, signing.identity, false);
    notarize(dmg, dmg, signing.credentials);
    verifySignature(dmg, signing.identity);
  }
  execFileSync("hdiutil", ["verify", dmg], { stdio: "inherit" });
  await diskImage("attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg);
  try {
    verifyApp(join(mount, app), plan, signing?.identity);
    assert.equal(readlinkSync(join(mount, "Applications")), "/Applications");
  } finally {
    await diskImage("detach", mount);
  }
  mkdirSync("dist/release", { recursive: true });
  copyFileSync(dmg, join("dist/release", plan.dmg));
}

async function extractFromDmg(out: string, plan: Plan) {
  const dmg = join("dist/release", plan.dmg);
  const mount = join(out, "input-mount");
  mkdirSync(mount);
  await diskImage("attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg);
  try {
    assert.equal(readlinkSync(join(mount, "Applications")), "/Applications");
    execFileSync("ditto", [join(mount, "DSH NSH.app"), join(out, "DSH NSH.app")]);
  } finally {
    await diskImage("detach", mount);
  }
}

if (import.meta.main) {
  assert.equal(process.platform, "darwin");
  const { values: flags } = parseArgs({
    options: { sign: { type: "boolean" }, "skip-build": { type: "boolean" } },
  });
  assert(!flags["skip-build"] || flags.sign, "--skip-build requires --sign");
  const plan = macPlan(
    flags.sign
      ? { VERSION: appConfig.version, ARCH: process.arch, FLAVOR: "standard", ...process.env }
      : process.env,
    machine(),
    !!flags["skip-build"],
  );
  if (flags.sign && !flags["skip-build"] && plan.flavor === "offline")
    assert(process.env.DSH_NSH_OFFLINE_DIR, "Prepare offline resources before signing");
  const signing = flags.sign ? macSigning() : undefined;
  const out = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "dsh-macos-"));
  try {
    if (flags["skip-build"]) await extractFromDmg(out, plan);
    else buildApp(out, plan);
    await buildDmg(out, plan, signing);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
