import assert from "node:assert/strict";
import { symlinkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import config from "../../../nsh.json" with { type: "json" };
import { checkRuntime } from "./engine.ts";
import {
  checkDevice,
  checkExtensionEntry,
  checkInfo,
  iosPlan,
  payloadApp,
  signature,
} from "./package.ts";

test("unsigned iOS file and build number use the mobile release version", () => {
  const plan = iosPlan("1.2.3");
  assert.equal(plan.file, "DSH.NSH_1.2.3.unsigned.ipa");
  assert.equal(plan.build, "1002004");
  for (const version of ["", "v1.2.3", "1.0.1000", "1.02.3", "../1.2.3"]) {
    assert.throws(() => iosPlan(version));
  }
  const info = {
    CFBundleIdentifier: config.id,
    CFBundleVersion: plan.build,
    NSLocalNetworkUsageDescription: config.ios.infoPlist.NSLocalNetworkUsageDescription,
    CFBundleShortVersionString: plan.version,
    CFBundlePackageType: "APPL",
    CFBundleExecutable: "DSHNSH",
    DTPlatformName: "iphoneos",
    CFBundleSupportedPlatforms: ["iPhoneOS"],
  };
  checkInfo(info, plan);
  checkInfo({ ...info, NSLocalNetworkUsageDescription: undefined }, plan, true);
  for (const mismatch of [
    { CFBundleVersion: "1" },
    { NSLocalNetworkUsageDescription: undefined },
    { NSLocalNetworkUsageDescription: " " },
    { CFBundleShortVersionString: "1.2.4" },
    { CFBundleIdentifier: "com.example.app" },
    { CFBundleExecutable: "../bin" },
    { DTPlatformName: "iphonesimulator" },
    { CFBundleSupportedPlatforms: ["iPhoneSimulator"] },
  ])
    assert.throws(() => checkInfo({ ...info, ...mismatch }, plan));
});

test("the alpha IPA keeps its public name but requires numeric iOS versions", () => {
  const version = "0.1.0-alpha.1";
  const plan = iosPlan(version);
  assert.deepEqual(plan, {
    version: "0.1.0",
    build: "1",
    file: "DSH.NSH_0.1.0-alpha.1.unsigned.ipa",
  });
  const info = {
    CFBundleIdentifier: config.id,
    CFBundleVersion: "1",
    NSLocalNetworkUsageDescription: config.ios.infoPlist.NSLocalNetworkUsageDescription,
    CFBundleShortVersionString: "0.1.0",
    CFBundlePackageType: "APPL",
    CFBundleExecutable: "DSHNSH",
    DTPlatformName: "iphoneos",
    CFBundleSupportedPlatforms: ["iPhoneOS"],
  };
  checkInfo(info, plan);
  assert.throws(() => checkInfo({ ...info, CFBundleShortVersionString: version }, plan));
  assert.throws(() => checkInfo({ ...info, CFBundleVersion: "1001" }, plan));
  assert.throws(() => iosPlan("0.1.0-alpha.0"));
});

test("reject arm64 simulator, Catalyst, mixed architectures and missing build commands", () => {
  const output = (platform: string) =>
    `    cmd LC_BUILD_VERSION\n platform ${platform}\n    minos 15.0\n`;
  checkDevice("arm64\n", output("IOS"));
  checkDevice("arm64", output("2"));
  for (const platform of ["IOSSIMULATOR", "7", "MACCATALYST", "MACOS"]) {
    assert.throws(() => checkDevice("arm64", output(platform)));
  }
  assert.throws(() => checkDevice("arm64 x86_64", output("IOS")));
  assert.throws(() => checkDevice("arm64", ""));
  assert.throws(() => checkDevice("arm64", output("IOS") + output("IOSSIMULATOR")));
});

test("require extension LC_MAIN entry point to target _NSExtensionMain stub", () => {
  const loadCommands = [
    "Load command 1",
    "      cmd LC_SEGMENT_64",
    "  segname __TEXT",
    "   vmaddr 0x0000000100000000",
    "Load command 13",
    "      cmd LC_MAIN",
    "  entryoff 231516",
  ].join("\n");
  const indirectSymbols = [
    "Indirect symbols for (__TEXT,__stubs) 2 entries",
    "address            index name",
    "0x0000000100038850  3941 _CGRectGetWidth",
    "0x000000010003885c  3942 _NSExtensionMain",
    "Indirect symbols for (__DATA_CONST,__got) 1 entries",
    "0x000000010004da10  3942 _NSExtensionMain",
  ].join("\n");
  checkExtensionEntry(loadCommands, indirectSymbols);
  assert.throws(
    () => checkExtensionEntry(loadCommands.replace("231516", "227112"), indirectSymbols),
    /ITMS-90898/,
  );
  assert.throws(
    () => checkExtensionEntry(loadCommands, indirectSymbols.replace("_NSExtensionMain", "_main")),
    /ITMS-90898/,
  );
  assert.throws(() => checkExtensionEntry("", indirectSymbols));
});

test("distinguish unsigned, linker ad hoc, certificate and codesign errors", () => {
  assert.equal(signature(1, "DSHNSH: code object is not signed at all\n"), "unsigned");
  assert.equal(signature(0, "Executable=DSHNSH\nSignature=adhoc\n"), "adhoc");
  assert.throws(() => signature(0, "Authority=Apple Development"));
  assert.throws(() => signature(1, "invalid object format"));
  assert.throws(() => signature(null, ""));
});

test("require exactly Payload/DSH NSH.app without nested signed content", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ipa-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "Payload", "DSH NSH.app");
  mkdirSync(app, { recursive: true });
  assert.equal(payloadApp(root), app);
  for (const file of [
    "embedded.mobileprovision",
    "_CodeSignature",
    "Extra.appex",
    "Nested.framework",
  ]) {
    const path = join(app, file);
    writeFileSync(path, "unexpected");
    assert.throws(() => payloadApp(root));
    rmSync(path);
  }
  mkdirSync(join(root, "Payload", "Extra.app"));
  assert.throws(() => payloadApp(root));
});

test("a store IPA restricts application and Live Activities extension signature paths", (t) => {
  const root = mkdtempSync(join(tmpdir(), "signed-ipa-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "Payload", "DSH NSH.app");
  const appex = join(app, "PlugIns", "DSHActivities.appex");
  mkdirSync(join(app, "_CodeSignature"), { recursive: true });
  mkdirSync(join(appex, "_CodeSignature"), { recursive: true });
  writeFileSync(join(app, "embedded.mobileprovision"), "profile");
  writeFileSync(join(app, "_CodeSignature", "CodeResources"), "seal");
  writeFileSync(join(appex, "embedded.mobileprovision"), "ext-profile");
  writeFileSync(join(appex, "_CodeSignature", "CodeResources"), "ext-seal");
  assert.equal(payloadApp(root, true), app);
  assert.throws(() => payloadApp(root));
  mkdirSync(join(app, "nsh"));
  for (const file of [
    "embedded.mobileprovision",
    "_CodeSignature",
    "CodeResources",
    "Hidden.dylib",
    "Nested.app",
  ]) {
    const path = join(app, "nsh", file);
    writeFileSync(path, "bad");
    assert.throws(() => payloadApp(root, true));
    rmSync(path);
  }
  symlinkSync("embedded.mobileprovision", join(app, "link"));
  assert.throws(() => payloadApp(root, true));
});

test("an embedded engine requires the four device frameworks and runtime in both IPA stages", (t) => {
  const root = mkdtempSync(join(tmpdir(), "engine-ipa-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "Payload", "DSH NSH.app");
  const frameworks = join(app, "Frameworks");
  const names = ["NodeMobile", "DshNodeHost", "DshFlock", "DshRequireBuiltin"];
  for (const name of names) {
    const dir = join(frameworks, name + ".framework");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), "Mach-O");
    writeFileSync(join(dir, "Info.plist"), "plist");
  }
  assert.throws(() => payloadApp(root));
  mkdirSync(join(app, "dsh-runtime"));
  writeFileSync(join(app, "dsh-runtime/runtime.zip"), "payload");
  assert.throws(() => payloadApp(root));
  const host = join(frameworks, "DshNodeHost.framework");
  writeFileSync(join(host, "worker-preload.cjs"), "preload");
  assert.equal(payloadApp(root), app);
  assert.throws(() => payloadApp(root, true));
  for (const name of names) {
    const dir = join(frameworks, name + ".framework", "_CodeSignature");
    mkdirSync(dir);
    writeFileSync(join(dir, "CodeResources"), "seal");
  }
  assert.equal(payloadApp(root, true), app);
  assert.throws(() => payloadApp(root));
  for (const path of [
    join(host, "embedded.mobileprovision"),
    join(frameworks, "Unexpected.framework"),
    join(app, "DshFlock.framework"),
    join(app, "libdsh_flock.so"),
  ]) {
    writeFileSync(path, "unexpected");
    assert.throws(() => payloadApp(root, true));
    rmSync(path);
  }
  rmSync(join(frameworks, "DshFlock.framework"), { recursive: true });
  assert.throws(() => payloadApp(root, true));
});

test("iOS composition pins the engine versions and loads native addons from signed frameworks", () => {
  const manifest = {
    schema: 1,
    dshVersion: "0.3.0-rc.2",
    nodeVersion: "24.22.1",
    runtimeVersion: "ios-0123456789abcdef01234567",
    files: [
      { path: "node_modules/@deepseek-ai/dsh/lib/bin.js" },
      { path: "runtime/ohos/preload.mjs" },
      { path: "node_modules/@dsh-go/ohos-native/index.cjs" },
    ],
  };
  const loader =
    "flock: 'DshFlock.framework/DshFlock', 'require-builtin': 'DshRequireBuiltin.framework/DshRequireBuiltin',";
  checkRuntime(manifest, loader);
  for (const mismatch of [
    { dshVersion: "0.4.0-rc.1" },
    { nodeVersion: "24.0.0" },
    { runtimeVersion: "ohos-0123456789abcdef01234567" },
    { files: manifest.files.slice(1) },
    { files: [...manifest.files, { path: "lib/addon.node" }] },
  ]) {
    assert.throws(() => checkRuntime({ ...manifest, ...mismatch }, loader));
  }
  assert.throws(() => checkRuntime(manifest, loader + loader));
  assert.throws(() => checkRuntime(manifest, loader + "libdsh_flock.so"));
  assert.throws(() => checkRuntime(manifest, ""));
});
