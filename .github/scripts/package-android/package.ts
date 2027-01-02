import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { mobileBuild, verifyMobileTag } from "../release/mobile.ts";

const abis = ["arm64-v8a", "x86_64"];
const ndk = "27.3.13750724";
const tools = "35.0.0";

export function androidPlan(env: NodeJS.ProcessEnv, release: boolean) {
  const { VERSION: version, RUNNER_TEMP: temp, ANDROID_HOME: sdk } = env;
  assert(version && temp && sdk, "Missing Android build environment");
  const build = mobileBuild(version);
  if (release) verifyMobileTag(env, version);
  const name = `DSH.NSH_${version}`;
  return {
    version,
    build,
    temp,
    sdk,
    tools: join(sdk, "build-tools", tools),
    test: join(temp, "android-test", `${name}.test.apk`),
    signed: join(temp, "android-release", `${name}.apk`),
  };
}

type Plan = ReturnType<typeof androidPlan>;

function run(command: string, ...args: string[]) {
  execFileSync(command, args, { stdio: "inherit" });
}

// Hosted Ubuntu images provide the JDK and Android command-line tools.
function prepareSdk(plan: Plan, build: boolean) {
  const { JAVA_HOME_17_X64: java, GITHUB_ENV: env, GITHUB_PATH: path } = process.env;
  assert(java && env && path, "Expected GitHub's hosted JDK 17");
  appendFileSync(env, `JAVA_HOME=${java}\n`);
  appendFileSync(path, `${java}/bin\n`);
  process.env.JAVA_HOME = java;
  const packages = [`build-tools;${tools}`];
  if (build) {
    run("rustup", "target", "add", "aarch64-linux-android", "x86_64-linux-android");
    packages.push("platforms;android-28", "platforms;android-36", `ndk;${ndk}`);
    appendFileSync(env, `ANDROID_NDK_HOME=${join(plan.sdk, "ndk", ndk)}\n`);
  }
  run(join(plan.sdk, "cmdline-tools/latest/bin/sdkmanager"), ...packages);
}

export function verifyContents(plan: Plan, badging: string, listing: string) {
  const identity = `package: name='dev.dshnsh.app' versionCode='${plan.build}' versionName='${plan.version}'`;
  assert(badging.startsWith(identity), "Wrong Android identity, version or build number");
  assert(!/^application-debuggable\b/m.test(badging), "Debuggable APK");
  assert.match(badging, /^targetSdkVersion:'28'$/m, "Unexpected local engine target SDK");
  const entries = new Map<string, number>();
  for (const line of listing.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+\d{2,4}-\d\d-\d{2,4}\s+\d\d:\d\d\s+(.+)$/.exec(line);
    if (!match) continue;
    const [, length, name] = match;
    if (name.endsWith("/")) continue;
    assert(!name.startsWith("assets/runtime/"), "Android runtime must be installed on demand");
    assert(!entries.has(name), "Duplicate APK entry");
    entries.set(name, Number(length));
    if (name.startsWith("lib/")) assert(abis.includes(name.split("/")[1]), "Unexpected APK ABI");
  }
  for (const file of [
    "AndroidManifest.xml",
    "classes.dex",
    "assets/nsh/bundle.nshc",
    "assets/nsh/app.json",
    "assets/nsh/capabilities.json",
    ...abis.flatMap((abi) =>
      ["nsh", "proot", "proot-loader", "talloc", "android-shmem"].map(
        (name) => `lib/${abi}/lib${name}.so`,
      ),
    ),
  ]) {
    assert(entries.get(file), `Missing or empty ${file}`);
  }
}

export function verifySigner(report: string, fingerprint?: string) {
  assert.match(report, /^Number of signers: 1$/m);
  assert.match(report, /^Verified using v[23] scheme .*: true$/m);
  const subject = /^Signer #1 certificate DN: (.+)$/m.exec(report)?.[1];
  assert(subject, "Missing Android signer identity");
  const debug = /CN\s*=\s*Android Debug\b/i.test(subject);
  if (fingerprint === undefined) {
    assert(debug, "Expected a test-signed APK");
    return;
  }
  assert(!debug, "Refusing to release an Android debug signature");
  const actual = /^Signer #1 certificate SHA-256 digest: ([a-f0-9]{64})$/im.exec(report)?.[1];
  assert(actual && actual.toLowerCase() === fingerprint, "Unexpected Android release signer");
}

export function verifyApk(plan: Plan, fingerprint?: string) {
  const file = fingerprint === undefined ? plan.test : plan.signed;
  assert.deepEqual(readdirSync(dirname(file)), [basename(file)]);
  const stat = lstatSync(file);
  assert(stat.size < 70_000_000, "Android APK exceeds the 70 MB size budget");
  assert(stat.isFile() && stat.size > 0, "Expected a nonempty APK");
  const output = (tool: string, ...args: string[]) =>
    execFileSync(tool, [...args, file], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  output(join(plan.tools, "zipalign"), "-c", "-P", "16", "4");
  verifySigner(
    output(join(plan.tools, "apksigner"), "verify", "--verbose", "--print-certs"),
    fingerprint,
  );
  verifyContents(plan, output(join(plan.tools, "aapt2"), "dump", "badging"), output("unzip", "-l"));
}

function buildApk(plan: Plan) {
  run("bun", "run", "prepare:android");
  const out = join(plan.temp, "nsh-apk");
  run(
    "nsh",
    "package",
    ".",
    "--target",
    "android",
    "--format",
    "apk",
    "--abi",
    abis.join(","),
    "--name",
    "DSH NSH",
    "--icon",
    resolve("assets/icon.png"),
    "--app-version",
    plan.version,
    "--build",
    String(plan.build),
    "--out",
    out,
  );
  mkdirSync(join(plan.temp, "android-test"));
  renameSync(join(out, "DSH NSH.apk"), plan.test);
  verifyApk(plan);
}

if (import.meta.main) {
  const command = process.argv[2];
  const plan = androidPlan(process.env, command === "verify" || process.env.RELEASE === "true");
  if (command === "prepare") prepareSdk(plan, true);
  else if (command === "build") buildApk(plan);
  else if (command === "verify") {
    prepareSdk(plan, false);
    verifyApk(plan);
  } else throw new Error("Expected prepare, build or verify");
}
