import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildEnvironment } from "../apple/identity.ts";

// This revision pins the DSH composition, native addon sources and NodeMobile checksum.
const upstream = "https://github.com/ccch1mneyyy/dsh-Go.git";
const revision = "f23b35dda18a5b71d40b1e7041e072a34a5f3569";
const frameworks = ["NodeMobile", "DshNodeHost", "DshFlock", "DshRequireBuiltin"];
const loader = "node_modules/@dsh-go/ohos-native/index.cjs";

export function engineFrameworks(app: string) {
  return frameworks.map((name) => ({ name, dir: join(app, "Frameworks", name + ".framework") }));
}

export function buildEngine(app: string, out: string) {
  const cwd = join(out, "dsh-go");
  mkdirSync(cwd);
  const env = { ...buildEnvironment(process.env), DSH_IOS_ENGINE_WORK: join(out, "engine-work") };
  const run = (tool: string, ...args: string[]) =>
    execFileSync(tool, args, { cwd, env, stdio: "inherit" });
  run("git", "init", "--quiet");
  run("git", "fetch", "--no-tags", "--depth=1", upstream, revision);
  run("git", "-c", "core.autocrlf=false", "checkout", "--detach", revision);
  // Composition checks the unmodified shared host's runtime dependencies first.
  run("bash", "tooling/ios/prepare-engine.sh");
  run("git", "apply", join(import.meta.dirname, "../../../runtime/ios/host.patch"));
  run("bash", "tooling/ios/build-engine-native.sh", "iphoneos", join(app, "Frameworks"));
  // The direct clang builds emit minimal plists without Xcode's device metadata.
  for (const { name, dir } of engineFrameworks(app)) {
    if (name === "NodeMobile") continue;
    const plist = join(dir, "Info.plist");
    run("plutil", "-replace", "DTPlatformName", "-string", "iphoneos", plist);
    run("plutil", "-replace", "CFBundleSupportedPlatforms", "-json", '["iPhoneOS"]', plist);
  }

  const engine = join(cwd, "app/ios/Engine");
  const device = join(engine, "NodeMobile.xcframework/ios-arm64/NodeMobile.framework");
  const target = join(app, "Frameworks/NodeMobile.framework");
  mkdirSync(target);
  copyFileSync(join(device, "Info.plist"), join(target, "Info.plist"));
  copyFileSync(join(device, "NodeMobile"), join(target, "NodeMobile"));
  // The pinned XCFramework ZIP stores this device binary as 0644.
  chmodSync(join(target, "NodeMobile"), 0o755);
  mkdirSync(join(app, "dsh-runtime"));
  copyFileSync(join(engine, "runtime.zip"), join(app, "dsh-runtime/runtime.zip"));
}

export function hasEngine(app: string) {
  return existsSync(join(app, "Frameworks")) || existsSync(join(app, "dsh-runtime"));
}

export function checkEngineLayout(app: string, signed: boolean) {
  assert.deepEqual(
    readdirSync(join(app, "Frameworks")).sort(),
    frameworks.map((name) => name + ".framework").sort(),
  );
  for (const { name, dir } of engineFrameworks(app)) {
    const files = [name, "Info.plist"];
    if (name === "DshNodeHost") files.push("worker-preload.cjs");
    const entries = signed ? [...files, "_CodeSignature"] : files;
    assert.deepEqual(readdirSync(dir).sort(), entries.sort());
    if (signed) assert.deepEqual(readdirSync(join(dir, "_CodeSignature")), ["CodeResources"]);
    for (const file of files) {
      const stat = lstatSync(join(dir, file));
      assert(stat.isFile() && stat.size > 0, "Invalid framework file: " + join(dir, file));
    }
  }
  assert.deepEqual(readdirSync(join(app, "dsh-runtime")), ["runtime.zip"]);
  assert(lstatSync(join(app, "dsh-runtime/runtime.zip")).isFile());
}

type RuntimeManifest = {
  schema: number;
  runtimeVersion: string;
  dshVersion: string;
  nodeVersion: string;
  files: { path: string }[];
};

export function checkRuntime(manifest: RuntimeManifest, nativeLoader: string) {
  assert.equal(manifest.schema, 1);
  assert.match(manifest.runtimeVersion, /^ios-[0-9a-f]{24}$/);
  assert.equal(manifest.dshVersion, "0.3.0-rc.2");
  assert.equal(manifest.nodeVersion, "24.22.1");
  const paths = new Set(manifest.files.map((file) => file.path));
  assert.equal(paths.size, manifest.files.length);
  for (const path of paths) assert.doesNotMatch(path, /\.(?:node|dylib|so(?:\..*)?)$/i);
  for (const path of [
    loader,
    "node_modules/@deepseek-ai/dsh/lib/bin.js",
    "runtime/ohos/preload.mjs",
  ]) {
    assert(paths.has(path), "Missing iOS runtime entry: " + path);
  }
  for (const mapping of [
    "flock: 'DshFlock.framework/DshFlock',",
    "'require-builtin': 'DshRequireBuiltin.framework/DshRequireBuiltin',",
  ]) {
    assert.equal(nativeLoader.split(mapping).length, 2, "Missing or duplicate addon: " + mapping);
  }
  assert.doesNotMatch(nativeLoader, /libdsh_(?:flock|require_builtin)\.so/);
}

export function verifyRuntime(app: string) {
  const archive = join(app, "dsh-runtime/runtime.zip");
  execFileSync("unzip", ["-tqq", archive]);
  const read = (entry: string) =>
    execFileSync("unzip", ["-p", archive, entry], { encoding: "utf8", maxBuffer: 16 << 20 });
  checkRuntime(JSON.parse(read("manifest.json")), read("files/" + loader));
}
